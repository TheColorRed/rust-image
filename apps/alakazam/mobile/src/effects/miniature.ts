import { owning } from '@/src/lib/native/native-handles';
import { contrast, exposure, saturation } from '@abra/core/adjustments';
import { BlurType, focusBlur, FocusGeometry, FocusShape, gaussianBlur, sharpen } from '@abra/core/filters';
import { type ImageLike } from '@abra/core/image';

/** The widest blur above and below the sharp band, as a share of the photo's shorter side, so it looks the same on every photo. */
const BLUR_REACH = 0.06;
/** The most saturation and contrast the Color and Contrast sliders add, each out of 100. */
const SATURATION = 80;
const CONTRAST = 30;
/** The most gamma the Color slider adds. It opens up the shadows, since a toy model is lit evenly and brightly. */
const LIFT = 0.45;

/**
 * The band saved after the four sliders, as `EllipseHandles` has an oval: x, y, half width, half height, turn, the sharp part and
 * the blur from 0 to 1. The half height is how far from the middle the blur is full, and the half width is not used. With none saved, a level
 * band a little below the middle of a photo of this size.
 */
export const miniatureBand = (values: readonly number[], width: number, height: number): number[] => {
  const saved = values.slice(4);
  const [x, y, across, down, turn, sharp] =
    saved.length === 6 ? saved : [0.5, 0.55, (0.8 * width) / Math.min(width, height), 0.92, 0, 0.3];
  return [x, y, across, down, turn, sharp, values[0] / 100];
};

/**
 * Makes `photo` look like a toy model: sharp in a narrow band, blurred above and below it, with brighter color and contrast.
 * `values` are the blur, the color, the contrast and the sharpening, each out of 100, then the band.
 */
export const miniature = (photo: ImageLike, values: number[]): void =>
  owning(keep => {
    const [x, y, , down, turn, sharp] = miniatureBand(values, photo.width(), photo.height());
    // Sharpened before the blur, so only the band keeps the crisp edges.
    if (values[3] > 0) keep(keep(sharpen()).withAmount(values[3] / 100)).applyDeferred(photo);
    if (values[1] > 0) keep(keep(exposure(0)).withGamma(1 + (LIFT * values[1]) / 100)).applyDeferred(photo);
    if (values[1] > 0) keep(saturation(Math.round((SATURATION * values[1]) / 100))).applyDeferred(photo);
    if (values[2] > 0) keep(contrast((CONTRAST * values[2]) / 100)).applyDeferred(photo);
    const radius = Math.round((Math.min(photo.width(), photo.height()) * BLUR_REACH * values[0]) / 100);
    if (radius === 0) return;
    // A half turn of a band is the same band.
    const rotation = (((((turn * 180) / Math.PI + 90) % 180) + 180) % 180) - 90;
    const base = keep(keep(keep(new FocusGeometry()).withRadius(down)).withSharpness(sharp));
    const band = keep(keep(keep(base.withRotation(rotation)).withCenterX(x)).withCenterY(y));
    const outside = BlurType.Gaussian.new(keep(gaussianBlur(radius)));
    const shaped = keep(keep(focusBlur()).withShape(FocusShape.Horizontal));
    keep(keep(shaped.withGeometries([band])).withBlur(outside)).applyDeferred(photo);
  });
