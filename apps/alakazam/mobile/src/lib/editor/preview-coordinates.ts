import type { PreviewBox } from '@/src/state/gestures';
import { clamp } from '@/src/lib/utils/clamp';

export type PreviewPoint = { x: number; y: number };

/**
 * Where a screen point is before the photo is turned: the photo turns clockwise by `rotation` radians about the middle of the box,
 * outside its zoom and pan, so this turns the point back the other way about that middle.
 */
export function unrotatePreviewPoint(point: PreviewPoint, box: PreviewBox, rotation: number): PreviewPoint {
  if (rotation === 0) return point;
  const dx = point.x - box.width / 2;
  const dy = point.y - box.height / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { x: box.width / 2 + cos * dx + sin * dy, y: box.height / 2 - sin * dx + cos * dy };
}

/** The size of the photo, in pixels, in the picture the point is in. */
type PhotoSize = { width: number; height: number };

/**
 * How the photo is shown in the preview box: its zoom and pan, and how far two fingers have turned it, clockwise, in radians (none
 * when left out).
 */
export type PreviewView = { box: PreviewBox; scale: number; translate: PreviewPoint; rotation?: number };

/** Where a preview-local point is on the photo, as shares of its width and height (outside 0 to 1 off the photo), or `null` when there is no photo or zoom to speak of. */
function shareOfPhoto(photo: PhotoSize, { box, scale, translate, rotation = 0 }: PreviewView, screenPoint: PreviewPoint): PreviewPoint | null {
  if (photo.width <= 0 || photo.height <= 0 || scale <= 0) return null;
  const point = unrotatePreviewPoint(screenPoint, box, rotation);
  const localX = (point.x - box.width / 2 - translate.x) / scale + box.width / 2;
  const localY = (point.y - box.height / 2 - translate.y) / scale + box.height / 2;
  const containScale = Math.min(box.width / photo.width, box.height / photo.height);
  const displayedWidth = photo.width * containScale;
  const displayedHeight = photo.height * containScale;
  const offsetX = (box.width - displayedWidth) / 2;
  const offsetY = (box.height - displayedHeight) / 2;
  return { x: (localX - offsetX) / displayedWidth, y: (localY - offsetY) / displayedHeight };
}

/** Maps a preview-local point through the view's zoom, pan and turn into the photo's pixels. A point off the photo is `null`. */
export function computePreviewImagePoint(photo: PhotoSize, view: PreviewView, screenPoint: PreviewPoint): PreviewPoint | null {
  const share = shareOfPhoto(photo, view, screenPoint);
  if (!share || share.x < 0 || share.x >= 1 || share.y < 0 || share.y >= 1) return null;
  return { x: share.x * photo.width, y: share.y * photo.height };
}

/** Like `computePreviewImagePoint`, but a point off the photo is pulled to the nearest point on its edge, so a loop drawn past it follows the edge. */
export function clampPreviewImagePoint(photo: PhotoSize, view: PreviewView, screenPoint: PreviewPoint): PreviewPoint | null {
  const share = shareOfPhoto(photo, view, screenPoint);
  if (!share) return null;
  const edge = 1 - Number.EPSILON;
  return { x: clamp(share.x, 0, edge) * photo.width, y: clamp(share.y, 0, edge) * photo.height };
}

/**
 * Where a point of the photo is in the preview box: the opposite of `computePreviewImagePoint`. The point is given as shares of the
 * photo's width and height (0 to 1), so it does not depend on the size of the copy of the photo being shown.
 */
export function computePreviewScreenPoint(photo: PhotoSize, { box, scale, translate, rotation = 0 }: PreviewView, share: PreviewPoint): PreviewPoint {
  const containScale = Math.min(box.width / photo.width, box.height / photo.height);
  const displayedWidth = photo.width * containScale;
  const displayedHeight = photo.height * containScale;
  const localX = (box.width - displayedWidth) / 2 + share.x * displayedWidth;
  const localY = (box.height - displayedHeight) / 2 + share.y * displayedHeight;
  // Zoomed and panned about the middle of the box, then turned about it.
  const dx = (localX - box.width / 2) * scale + translate.x;
  const dy = (localY - box.height / 2) * scale + translate.y;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { x: box.width / 2 + cos * dx - sin * dy, y: box.height / 2 + sin * dx + cos * dy };
}

/**
 * The part of a photo (each side from 0 to 1 of the whole photo: left, top, width, height) that a preview box shows at a zoom and
 * pan. The photo sits contained in the box; the part of the view past its edges is outside 0 to 1.
 */
export function previewViewport(
  photo: { width: number; height: number },
  box: { width: number; height: number },
  zoom: number,
  move: { x: number; y: number },
): [number, number, number, number] {
  const fit = Math.min(box.width / photo.width, box.height / photo.height);
  const size = { width: Math.max(1, photo.width * fit), height: Math.max(1, photo.height * fit) };
  const left = (-box.width / 2 - move.x) / zoom;
  const top = (-box.height / 2 - move.y) / zoom;
  return [
    (left + size.width / 2) / size.width,
    (top + size.height / 2) / size.height,
    box.width / zoom / size.width,
    box.height / zoom / size.height,
  ];
}
