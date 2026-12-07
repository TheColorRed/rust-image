import { BlendMode, blend, blended } from '@abra/core/blend';
import { Color } from '@abra/core/color';
import { ColorStop, Gradient, radialGradient } from '@abra/core/gradient';
import { ImageLike } from '@abra/core/image';

/**
 * Darkens the edges of `photo` in place. `strength` is 0 (nothing) to 1 (black corners).
 */
export const vignette = (photo: ImageLike, strength: number, distance: number = 0.5): void => {
  const width = photo.width();
  const height = photo.height();
  // Clear in the middle, darkening towards the oval that passes through the corners.
  const edges = shade(width, height, strength, distance, width / 2, height / 2, (width / 2) * Math.SQRT2, (height / 2) * Math.SQRT2, 0);
  // As the library writes it: blend the edges onto the photo.
  blend(edges).apply(photo);
};

/** The numbers of a vignette's oval, as `EllipseHandles` has them: x, y, half width, half height, turn, where the dark starts and the strength from 0 to 1. */
export const VIGNETTE_OVAL = 7;

/** How far inside the edges of the photo a new oval is, so all its handles are easy to take. */
const FITS = 0.8;
/** How far past the oval's line the dark is full, as a multiple of the oval: far enough for the corners of a new one. */
const REACH = 1.75;

/** The oval saved after the strength, its level at that strength. With none saved, one just inside the edges of a photo of this size. */
export const vignetteOval = (values: readonly number[], width: number, height: number): number[] => {
  const saved = values.slice(1);
  const short = Math.min(width, height);
  const [x, y, across, down, turn, inner] =
    saved.length === VIGNETTE_OVAL ? saved : [0.5, 0.5, (FITS * width) / short, (FITS * height) / short, 0, 0.75];
  return [x, y, across, down, turn, inner, values[0] / 100];
};

/**
 * `photo` darkened outside the oval of `values` (the strength out of 100, then the oval), made on the GPU when it is read. The oval's
 * inner part is clear, and the dark is full well past its line, towards the corners.
 */
export const placedVignette = (photo: ImageLike, values: number[]): ImageLike => {
  const width = photo.width();
  const height = photo.height();
  const [x, y, across, down, turn, inner] = vignetteOval(values, width, height);
  const reach = (Math.min(width, height) / 2) * REACH;
  const edges = shade(width, height, values[0] / 100, inner / REACH, x * width, y * height, across * reach, down * reach, (turn * 180) / Math.PI);
  return blended(photo, edges, BlendMode.Normal, 1);
};

/** A picture that is clear out to `distance` of the oval and black, as strong as `strength`, on it and beyond. */
const shade = (
  width: number,
  height: number,
  strength: number,
  distance: number,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  degrees: number,
): ImageLike => {
  const clear = Color.transparent();
  const dark = Color.fromRgba(0, 0, 0, Math.round(255 * strength));
  const gradient = new Gradient([new ColorStop(clear, 0), new ColorStop(clear, distance), new ColorStop(dark, 1)]);
  return radialGradient(width, height, gradient, x, y, radiusX, radiusY, degrees);
};
