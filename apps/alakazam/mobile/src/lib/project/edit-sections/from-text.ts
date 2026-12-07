import type { FromText } from '@/src/lib/project/edit-sections';
import { swatchesOf } from '@/src/lib/project/edit-sections/swatches';

// Here and not in the edit sections' index: the section files call it as they load, and the index imports them, so in the index it would
// not be defined yet when they run. This file imports only types and the swatches (which import nothing), so it is ready whenever it is
// imported. Plugins get both through the SDK.

/**
 * One amount of a slider from words: "make it 20% brighter", "a lot more contrast", "blur it a little". The person's amount is read in
 * percent and put on the slider's own range, so "half" is 20 on a blur that goes to 40 and 2.5 on a light slider that goes to 5. A `signed`
 * slider goes both ways from nothing (less or more, darker or brighter): its percent is from -100 to 100, a negative one taking the slider
 * below zero toward `min`. `at` is the place in a slider that holds several values; the others are kept. `whole` rounds to a whole number,
 * for a slider that only takes those.
 *
 * - `description`: What the amount does, as the reading model is told it, like "how much more (positive) or less (negative) contrast".
 * - `name`: The setting's name, `amount` unless the control reads several amounts (`combinedFromText`).
 */
export const amountFromText = (options: {
  slider: string;
  description: string;
  min: number;
  max: number;
  signed?: boolean;
  at?: number;
  whole?: boolean;
  name?: string;
}): FromText => {
  const name = options.name ?? 'amount';
  return {
    settings: [
      {
        name,
        type: 'number',
        description: `${options.description}, in percent`,
        min: options.signed ? -100 : 0,
        max: 100,
      },
    ],
    edit: read => {
      const amount = read[name];
      if (typeof amount !== 'number') return undefined;
      // "Soften it to 0.2" is a fraction of the whole, not 0.2 percent: the words keep the number as it was said.
      const share = Math.abs(amount) < 1 && !Number.isInteger(amount) ? amount : amount / 100;
      const { min, max } = options;
      let value = options.signed ? share * (share >= 0 ? max : -min) : min + share * (max - min);
      value = Math.min(max, Math.max(min, options.whole ? Math.round(value) : value));
      return options.at === undefined
        ? { slider: options.slider, value }
        : { slider: options.slider, set: { [options.at]: value } };
    },
  };
};

/**
 * Several settings of one slider from words at once: "a soft, light pink blush, not too strong" sets the color, the softness and the
 * strength together. Each part reads its own settings (their names must differ) and sets its own places of the slider; what all of them
 * read becomes one edit. Where two parts set the same place, the later one wins, so list a color before the amounts that refine it.
 */
export const combinedFromText = (...parts: FromText[]): FromText => {
  const settings = parts.flatMap(part => part.settings);
  const names = new Set(settings.map(setting => setting.name));
  if (names.size !== settings.length) throw new Error('combinedFromText: each part needs settings of its own names');
  return {
    settings,
    edit: (read, current) => {
      const edits = parts.flatMap(part => part.edit(read, current) ?? []);
      if (edits.length <= 1) return edits[0];
      let slider: string | undefined;
      const set: Record<number, number> = {};
      for (const edit of edits) {
        if (!('slider' in edit) || (slider !== undefined && edit.slider !== slider)) {
          throw new Error('combinedFromText: every part must set places of the same slider');
        }
        slider = edit.slider;
        if ('set' in edit) Object.assign(set, edit.set);
        else if (Array.isArray(edit.value)) edit.value.forEach((value, at) => (set[at] = value));
        else set[0] = edit.value;
      }
      return { slider: slider!, set };
    },
  };
};

/**
 * A color of a slider that is set with color swatches, from words: "red lipstick", "dye my hair platinum blonde". The color read is laid
 * on the sliders exactly as a swatch of that color would be: `values` is the one the control gives `swatchesOf`, so text, a swatch and the
 * color bar agree. Only the places `values` fills change; the others keep what the slider holds.
 *
 * - `description`: What the color is for, as the reading model is told it, like "the color of the lipstick".
 */
export const colorFromText = (options: {
  slider: string;
  description: string;
  values: Parameters<typeof swatchesOf>[1];
}): FromText => ({
  settings: [{ name: 'color', type: 'color', description: options.description }],
  edit: read => {
    if (typeof read.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(read.color)) return undefined;
    const [swatch] = swatchesOf([{ label: '', color: read.color }], options.values);
    const set = Object.fromEntries(swatch.values.flatMap((value, at) => (value === undefined ? [] : [[at, value]])));
    return { slider: options.slider, set };
  },
});
