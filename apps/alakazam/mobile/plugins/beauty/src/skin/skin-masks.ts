import { gaussianBlur } from '@abra/core/filters';
import { Mask, type MaskLike } from '@abra/core/mask';
import { owning, release, type Preloaded } from '@alakazam/sdk';
import { makeupMasks } from '../makeup/makeup-models';

export { makeupMasks };
/**
 * How much of a skin edit each part of the face loses, by the start of its name in `preloaded` (what `makeupMasks` made): 1 takes the
 * edit off the part completely, 0.5 leaves it half as strong. The skin model counts the eyes as skin, so an edit that tints or lightens
 * the skin must take them off or the whites of the eyes change color with it.
 */
export type FaceParts = Record<string, number>;

/**
 * For a tint of the skin (Tan, Lighten / Darken): the eyes keep their own color and the lips and mouth get half, to match the face. The
 * brows are tinted with the skin: their mask takes in skin around the hairs, and leaving it out left a pale patch over each eye.
 */
export const TINT_PARTS: FaceParts = { 'eye|': 1, 'lipstick|': 0.5, 'mouth|': 0.5 };
/** For an edit that replaces the skin's color (Even Skin Tone): none of the face's other parts get any of it. */
export const REPLACE_PARTS: FaceParts = { 'eye|': 1, 'brow|': 1, 'lipstick|': 1, 'mouth|': 1 };

/** How wide the fade from the skin into a part is, as a fraction of the part's width. */
const PART_FADE = 0.12;

/**
 * `skin` with the parts of the faces in `preloaded` taken off as much as `parts` says, faded in softly at their edges. Anything made is
 * handed to `keep`; `skin` itself is not changed. With nothing preloaded (no face found yet), `skin` is given back as it is.
 */
export const skinWithPartsEased = (skin: MaskLike, preloaded: Preloaded | undefined, keep: <T>(value: T) => T, parts: FaceParts): MaskLike => {
  if (!preloaded || Array.isArray(preloaded)) return skin;
  // A mask of one value scales a part to its share; one is made for each share below 1 and reused, and a part taken off completely needs none.
  const shares = new Map<number, MaskLike>();
  const scaleTo = (share: number) => {
    if (!shares.has(share)) {
      const values = new Uint8Array(skin.width() * skin.height()).fill(Math.round(255 * share));
      shares.set(share, keep(Mask.fromValues(skin.width(), skin.height(), values.buffer)));
    }
    return shares.get(share)!;
  };
  let eased = skin;
  for (const [key, part] of Object.entries(preloaded)) {
    const share = Object.entries(parts).find(([start]) => key.startsWith(start))?.[1];
    if (!share) continue;
    const bounds = (part as MaskLike).bounds(0);
    if (!bounds) continue;
    const blurred = keep((part as MaskLike).toImage());
    keep(gaussianBlur(bounds.width * PART_FADE)).apply(blurred);
    const faded = keep(Mask.fromImage(blurred));
    eased = keep(eased.subtracted(share >= 1 ? faded : keep(faded.multiplied(scaleTo(share)))));
  }
  return eased;
};


