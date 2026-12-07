import { BedrockRuntimeClient, ConverseCommand, ValidationException } from '@aws-sdk/client-bedrock-runtime';
import type { ImageFormat } from '@aws-sdk/client-bedrock-runtime';
import type { Context } from 'hono';
import { env } from 'hono/adapter';

/**
 * The vision model used to locate objects in a picture: Amazon Nova Lite, which is trained to give bounding boxes, at about
 * $0.00014 a find. Gemma 3 (4B and 27B) is not trained for it and made up evenly spaced boxes (2026-11-28).
 */
export const FIND_MODEL = 'amazon.nova-lite-v1:0';

export type Point = [number, number];
/** A sequence of points representing the path of the object in the image, up to 100 points. */
export type Path = Point[];
export type FindLocation = { center: Point; path: Path };

export type FindRequest = {
  /** A description of the object to find. */
  text: string;
  /** A PNG, JPEG, GIF or WebP image as base64 text, optionally in a data URI. */
  image: string;
};

export type FindResult = FindLocation[];

/** The largest request body. Lambda refuses anything over 6 MB. */
export const MAX_FIND_BODY_BYTES = 6_000_000;
const MAX_TEXT = 500;
const MAX_IMAGE_BYTES = 4_000_000;
const MAX_LOCATIONS = 50;
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,([\s\S]+)$/i;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

type Picture = { bytes: Uint8Array; format: ImageFormat };
type PreparedFindRequest = FindRequest & { picture: Picture };

export class InvalidFindResultError extends Error {}

/** Nova gives boxes on a 0 to 1000 scale of the image's width and height, the scale it was trained on. */
const BOX_SCALE = 1000;

const prompt = (text: string) =>
  [
    'Detect every visible object in the image that matches the description.',
    'For a part request such as heads, eyes, flowers or wheels, box just those parts, not the full people, faces, plants or vehicles that contain them.',
    `Answer with only one JSON array, best matches first, at most ${MAX_LOCATIONS} items: [{"box":[x1,y1,x2,y2]}, ...]`,
    `x1,y1 is the top-left corner and x2,y2 the bottom-right corner, on a 0 to ${BOX_SCALE} scale of the image width and height.`,
    'If the description is not visible, answer [].',
    '',
    `The object to find is: ${JSON.stringify(text)}`,
  ].join('\n');

const NUMBER = String.raw`(-?\d+(?:\.\d+)?)`;
const BOX = new RegExp(String.raw`\[\s*${NUMBER}\s*,\s*${NUMBER}\s*,\s*${NUMBER}\s*,\s*${NUMBER}\s*\]`, 'g');

/**
 * Reads the boxes as runs of four numbers in brackets, not as JSON: Nova Lite often leaves out a key or a brace
 * (`{"label": "pumpkin", [581, 100, 648, 153]]`) while its numbers are right.
 */
const resultIn = (answer: string): FindResult => {
  if (!answer.includes('[')) throw new InvalidFindResultError('The model did not return a location array');
  const boxes = [...answer.matchAll(BOX)].slice(0, MAX_LOCATIONS).map(match => match.slice(1, 5).map(Number));

  return boxes.flatMap(([x1, y1, x2, y2]) => {
    if (![x1, y1, x2, y2].every(value => value >= 0 && value <= BOX_SCALE)) {
      throw new InvalidFindResultError('The model returned invalid coordinates');
    }
    const [left, right] = [Math.min(x1, x2) / BOX_SCALE, Math.max(x1, x2) / BOX_SCALE];
    const [top, bottom] = [Math.min(y1, y2) / BOX_SCALE, Math.max(y1, y2) / BOX_SCALE];
    if (right <= left || bottom <= top) return [];
    const path: Path = [
      [left, top],
      [right, top],
      [right, bottom],
      [left, bottom],
    ];
    return [{ center: [(left + right) / 2, (top + bottom) / 2] as Point, path }];
  });
};

const formatIn = (bytes: Uint8Array): ImageFormat | undefined => {
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (
    bytes.length >= 6 &&
    (String.fromCharCode(...bytes.subarray(0, 6)) === 'GIF87a' || String.fromCharCode(...bytes.subarray(0, 6)) === 'GIF89a')
  )
    return 'gif';
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
    return 'webp';
  return undefined;
};

const pictureIn = (image: string): Picture | undefined => {
  const dataUri = DATA_IMAGE.exec(image);
  const encoded = (dataUri?.[2] ?? image).replace(/\s/g, '');
  if (!encoded || encoded.length % 4 === 1 || !BASE64.test(encoded)) return undefined;

  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return undefined;
  const format = dataUri ? (dataUri[1].toLowerCase() as ImageFormat) : formatIn(bytes);
  if (!format || formatIn(bytes) !== format) return undefined;
  return { bytes, format };
};

const requestIn = (body: unknown): PreparedFindRequest | undefined => {
  const { text, image } = (body ?? {}) as Partial<FindRequest>;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT || typeof image !== 'string') return undefined;
  const picture = pictureIn(image);
  return picture ? { text: text.trim(), image, picture } : undefined;
};

/** Calls Bedrock with one picture and a description. The client is made once and reused. */
export const createFindService = (region: string) => {
  const client = new BedrockRuntimeClient({ region });
  return {
    run: async (request: FindRequest & { picture?: Picture }, signal?: AbortSignal): Promise<FindResult> => {
      const picture = request.picture ?? pictureIn(request.image);
      if (!picture) throw new Error('The find request has no valid image');
      const response = await client.send(
        new ConverseCommand({
          modelId: FIND_MODEL,
          messages: [
            {
              role: 'user',
              content: [
                { image: { format: picture.format, source: { bytes: picture.bytes } } },
                { text: prompt(request.text) },
              ],
            },
          ],
          inferenceConfig: { maxTokens: 1500, temperature: 0 },
        }),
        { abortSignal: signal },
      );
      const answer = response.output?.message?.content?.map(part => part.text ?? '').join('') ?? '';
      return resultIn(answer);
    },
  };
};

/** Made on the first request, from the server's `AWS_REGION`, and reused after that. */
let find: ReturnType<typeof createFindService> | undefined;

/**
 * Endpoint handler for `POST /ai/find`. The body is `{ text, image }`, with an image encoded as base64.
 * The response is an array of locations. Coordinates are normalized to the image: `center` is `[x, y]` and `path`
 * is an outline of `[x, y]` points. The client can multiply each axis by its original image dimensions regardless of the
 * scaled copy used for the request. An empty array means the description was not found.
 */
export const runFind = async (c: Context) => {
  const request = requestIn(await c.req.json().catch(() => undefined));
  if (!request) {
    return c.json(
      {
        error: `The body must contain text of at most ${MAX_TEXT} characters and a base64 PNG, JPEG, GIF or WebP image of at most ${MAX_IMAGE_BYTES} bytes`,
      },
      400,
    );
  }
  const { AWS_REGION } = env<{ AWS_REGION?: string }>(c);
  find ??= createFindService(AWS_REGION ?? 'us-east-1');
  try {
    return c.json(await find.run(request, c.req.raw.signal));
  } catch (error) {
    if (error instanceof ValidationException) return c.json({ error: error.message }, 400);
    if (error instanceof InvalidFindResultError) {
      console.error('Finding an object returned invalid coordinates', error);
      return c.json({ error: 'The object could not be located reliably' }, 502);
    }
    console.error('Finding an object failed', error);
    return c.json({ error: 'The image could not be searched' }, 502);
  }
};
