import { exposure, grayscale, saturation } from '@abra/core/adjustments';
import { blend } from '@abra/core/blend';
import { Color } from '@abra/core/color';
import { guided } from '@abra/core/filters';
import { Mask, type MaskLike } from '@abra/core/mask';
import { areaMask } from '@/src/lib/native/area-mask';
import { type AbraImageLike } from '@alakazam/mobile';
import { owning } from '@/src/lib/native/native-handles';

/** How far around an edge of the color the softening looks for the real edge in the photo, as a fraction of its shorter side. */
const EDGE_REACH = 0.008;
/** How much change in brightness the softening takes for an edge: smaller follows fainter edges. */
const EDGE_SENSITIVITY = 0.001;

/** One color to keep: its hue in degrees, how many degrees of hue on each side count as it, and the area it is kept in as rings of `[x, y]` fractions of the photo (0 to 1). No area means the whole photo. */
export interface SplashColor {
  hue: number;
  range: number;
  area?: number[][][];
}

export interface SplashLook {
  /** How pale or dark a shade may be and still count as its color, from 0 (strong colors only) to 1 (faint shades too). */
  shades: number;
  /** How much lighter (up to 1) or darker (down to -1) the black and white part is. */
  grayLight: number;
  /** How much more colorful the kept colors are, from 0 (as they were) to 1. */
  pop: number;
}

/**
 * Keeps the colors in `colors` in `photo` and turns everything else black and white. A color is kept only inside its own area,
 * so a matching color outside that area turns gray. With no colors the whole photo turns black and white. The edge between the
 * colors and the gray is softened along the edges in the photo, so it does not cut hard. Changes `photo` in place.
 */
export const colorSplash = (photo: AbraImageLike, colors: SplashColor[], { shades, grayLight, pop }: SplashLook): void =>
  owning((keep) => {
    const width = photo.width();
    const height = photo.height();
    const colored = keep(photo.clone());
    let chosen: MaskLike | undefined;
    // The union of every color's area. Unset when a color has no area, which keeps the whole photo in reach.
    let bounds: MaskLike | undefined;
    let unbounded = false;
    for (const { hue, range, area } of colors) {
      const color = keep(Color.fromHsv(hue, 1, 1));
      let mask: MaskLike = keep(Mask.fromColorRange(photo, color, range, 0.4 - 0.35 * shades, 0.2 - 0.18 * shades, 0.3));
      if (area) {
        const region = keep(areaMask(area, width, height, keep));
        mask = keep(mask.multiplied(region));
        bounds = bounds ? keep(bounds.maximum(region)) : region;
      } else {
        unbounded = true;
      }
      chosen = chosen ? keep(chosen.maximum(mask)) : mask;
    }
    keep(grayscale()).apply(photo);
    // Exposure scales the light, so lighter and darker keep the shading, unlike adding to every pixel.
    if (grayLight !== 0) keep(exposure(grayLight * 1.5)).apply(photo);
    if (!chosen) return;
    // The fade is applied first and the outline is applied after it, so the blur cannot spread a color past the outline.
    const edge = keep(chosen.toImage());
    // `colored` is still the untouched photo here, so it is the picture whose edges are followed.
    keep(guided(colored, Math.max(2, Math.round(Math.min(width, height) * EDGE_REACH)), EDGE_SENSITIVITY)).apply(edge);
    if (pop > 0) keep(saturation(Math.round(pop * 80))).apply(colored);
    let faded: MaskLike = keep(Mask.fromImage(edge));
    if (!unbounded && bounds) faded = keep(faded.multiplied(bounds));
    keep(faded).applyToImage(colored);
    keep(blend(colored)).apply(photo);
  });
