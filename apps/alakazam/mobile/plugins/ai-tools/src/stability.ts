import { ResizeTarget } from '@abra/core/canvas';
import { Fill } from '@abra/core/fill';
import type { Rect } from '@abra/core/geometry';
import { Image, ImageFormat, type ImageLike } from '@abra/core/image';
import { Mask, TransformAlgorithm } from '@abra/core/mask';
import { transform } from '@abra/core/transform';
import { app, areaMask, areaSpots, owning, type Keep } from '@alakazam/sdk';

/** The Alakazam API (`apps/alakazam/website/api`), which holds the AWS access and calls Stability AI on Bedrock. */
const API_URL = 'https://tjoq4e6vml44h2ykvxwgrz6pgm0njbdw.lambda-url.us-east-1.on.aws';

/**
 * The most pixels sent for a picture. The API takes at most 6 MB a request (Lambda's limit) and Bedrock at most 9.4 million pixels, so a
 * bigger picture is sent smaller and the answer is scaled back up, which makes what the service drew softer than the photo was.
 */
export const MAX_SENT_PIXELS = 2048 * 2048;
/** Bedrock wants the sides of a picture within 2.5 times each other. */
const MAX_ASPECT = 2.5;
/** How far Bedrock grows and softens a mask's edge (its `grow_mask` default), in the pixels sent. */
const GROW = 5;

/** Calls one Stability AI service through the API and gives the picture it made, as base64. */
async function call(service: string, params: Record<string, unknown>): Promise<string> {
  const response = await fetch(`${API_URL}/ai/stability/${service}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const answer = await response.json().catch(() => undefined);
  if (!response.ok || typeof answer?.image !== 'string') throw new Error(answer?.error ?? `the service answered ${response.status}`);
  return answer.image;
}

/** `picture` as base64 JPEG to send, shrunk first when it has more than `most` pixels. */
async function sendable(picture: ImageLike, keep: Keep, most = MAX_SENT_PIXELS): Promise<{ data: string; scale: number }> {
  const scale = Math.min(1, Math.sqrt(most / (picture.width() * picture.height())));
  let sent = picture;
  if (scale < 1) {
    sent = keep(picture.clone());
    const size = { width: Math.round(picture.width() * scale), height: Math.round(picture.height() * scale) };
    owning(k => k(transform().withSize(ResizeTarget.Exact.new(size))).apply(sent));
  }
  return { data: await sent.writeBase64Async(ImageFormat.Jpeg, { quality: 95 }), scale };
}

/** The picture a service gave, read off the JavaScript thread and scaled to `width` by `height` when it is another size. */
async function received(data: string, width: number, height: number, keep: Keep): Promise<ImageLike> {
  const made = keep(await Image.readBase64Async(data));
  if (made.width() !== width || made.height() !== height)
    owning(k => k(transform().withSize(ResizeTarget.Exact.new({ width, height }))).apply(made));
  return made;
}

/**
 * Runs a tool on the editor's photo as one AI job: `make` gives the new photo, which replaces the old one, and the change becomes a
 * step of the history that can be undone. `area` is what was circled, for a tool that works on part of the photo; it is cleared after.
 */
export async function edit(
  key: string,
  job: { notice: string; detail?: string; failure: string },
  make: (photo: ImageLike, keep: Keep) => Promise<ImageLike | undefined>,
  area?: number[][][],
) {
  const image = app.editor.currentImage();
  if (!image || !app.editor.hasHistory()) return;
  const done = await app.ai.job(
    { key, progress: key, notice: { text: job.notice, subText: '', detail: job.detail ?? '' }, failure: job.failure },
    () =>
      owning(async keep => {
        const result = await make(image, keep);
        if (result) app.editor.replaceImage(image, result);
      }),
  );
  if (!done || app.editor.currentImage() !== image) return;
  if (area) app.editor.setArea(key, []);
  const spots = area ? areaSpots(area, image.width(), image.height()) : [];
  app.history.commitRetouch({ type: 'plugin-retouch', key, ...(area ? { area } : {}), spots });
  try {
    await app.history.save();
  } catch (error) {
    app.tools.setMessage(key, `Could not save it: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The part of the photo to send for an area: the circled part with room around it, so the model sees what it has to fit in with. */
function boxAround(bounds: Rect, width: number, height: number): Rect {
  const margin = Math.max(128, Math.round(Math.max(bounds.width, bounds.height) / 2));
  let left = bounds.x - margin;
  let top = bounds.y - margin;
  let right = bounds.x + bounds.width + margin;
  let bottom = bounds.y + bounds.height + margin;
  const boxWidth = right - left;
  const boxHeight = bottom - top;
  if (boxWidth > boxHeight * MAX_ASPECT) {
    const grow = (boxWidth / MAX_ASPECT - boxHeight) / 2;
    top -= grow;
    bottom += grow;
  } else if (boxHeight > boxWidth * MAX_ASPECT) {
    const grow = (boxHeight / MAX_ASPECT - boxWidth) / 2;
    left -= grow;
    right += grow;
  }
  left = Math.max(0, Math.floor(left));
  top = Math.max(0, Math.floor(top));
  right = Math.min(width, Math.ceil(right));
  bottom = Math.min(height, Math.ceil(bottom));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Has `service` redraw the circled `area` of `photo` (Inpaint, Erase), with `params` for what to draw. Only a box round the area is sent,
 * at full size when it fits, and only the circled part of the answer (with the soft edge the service adds round it) is taken, so the rest of
 * the photo keeps its own pixels.
 */
export async function redrawArea(
  service: string,
  params: Record<string, unknown>,
  photo: ImageLike,
  area: number[][][],
  keep: Keep,
): Promise<ImageLike | undefined> {
  const mask = areaMask(area, photo.width(), photo.height(), keep);
  const bounds = mask.bounds(0);
  if (!bounds) return undefined;
  const box = boxAround(bounds, photo.width(), photo.height());
  const patch = keep(photo.cropped(box.x, box.y, box.width, box.height));
  const patchMask = keep(mask.cropped(box));
  const [picture, maskPicture] = await Promise.all([
    sendable(patch, keep),
    (async () => {
      const scale = Math.min(1, Math.sqrt(MAX_SENT_PIXELS / (box.width * box.height)));
      const sized = scale < 1 ? keep(patchMask.resized(Math.round(box.width * scale), Math.round(box.height * scale), TransformAlgorithm.Bilinear)) : patchMask;
      return keep(sized.toImage()).writeBase64Async(ImageFormat.Png, undefined);
    })(),
  ]);
  const data = await call(service, { ...params, image: picture.data, mask: maskPicture, grow_mask: GROW, output_format: 'jpeg' });
  const made = await received(data, box.width, box.height, keep);
  const blend = keep(patchMask.dilated(Math.ceil(GROW / picture.scale)));
  blend.fillImage(patch, keep(Fill.image(made)));
  const result = keep(photo.clone());
  result.drawImageAt(patch, [box.x, box.y]);
  return result;
}

/**
 * Has `service` redraw the whole photo (Search and Replace, Restyle, ...), with `params` for what to draw and `pictures` for any other
 * picture it takes (a style to copy), sent at up to a quarter of the photo's size each. The answer is scaled to the photo's size.
 */
export async function redrawPhoto(
  service: string,
  params: Record<string, unknown>,
  photo: ImageLike,
  keep: Keep,
  pictures: Record<string, ImageLike> = {},
  photoName = 'image',
): Promise<ImageLike> {
  const others = Object.entries(pictures);
  const most = others.length ? MAX_SENT_PIXELS / 2 : MAX_SENT_PIXELS;
  const [sent, ...extra] = await Promise.all([sendable(photo, keep, most), ...others.map(([, picture]) => sendable(picture, keep, MAX_SENT_PIXELS / 4))]);
  const named = Object.fromEntries(others.map(([name], index) => [name, extra[index].data]));
  const data = await call(service, { ...params, ...named, [photoName]: sent.data, output_format: 'jpeg' });
  return received(data, photo.width(), photo.height(), keep);
}

/** Has `service` cut the photo out (Remove Background) and gives the mask of what it kept, the size of the photo. */
export async function cutOut(service: string, photo: ImageLike, keep: Keep) {
  const sent = await sendable(photo, keep);
  const data = await call(service, { image: sent.data, output_format: 'png' });
  const made = keep(await Image.readBase64Async(data));
  return keep(keep(Mask.fromAlpha(made)).resized(photo.width(), photo.height(), TransformAlgorithm.Bilinear));
}
