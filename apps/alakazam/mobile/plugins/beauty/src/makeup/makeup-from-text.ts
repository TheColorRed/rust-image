import { amountFromText, type FromText } from '@alakazam/sdk';

/**
 * Reads one place of the makeup slider `slider` from words, in percent of its range ("make the blush bigger", "a softer edge"). Give each
 * a `name` of its own so `combinedFromText` can read them all from one request.
 */
export const amountOf =
  (slider: string) =>
  (name: string, at: number, description: string, min = 0, max = 1): FromText =>
    amountFromText({ slider, name, at, description, min, max });

/** The color, size, strength, colorfulness and brightness of a slider laid out as Eyeshadow's, Concealer's and Brow Highlight's are. */
export const colorSizeStrengthFromText = (slider: string, what: string): FromText[] => {
  const amount = amountOf(slider);
  return [
    amount('size', 1, `how big the ${what} is`, 0.3, 3),
    amount('strength', 2, `how strong or opaque the ${what} is`),
    amount('colorfulness', 3, `how vivid the ${what} color is`),
    amount('brightness', 4, `how light the ${what} color is`),
  ];
};
