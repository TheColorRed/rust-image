import type { Rgb } from '@/src/lib/color/color-math';
import { pickerChannel, type PickRequest } from '@/src/state/picker-channel';

/** A named color offered in the picker, so the common colors are one tap and not a drag. */
export type ColorSwatch = { label: string; rgb: Rgb };

/** The color a person picked, and how strong it is (255 is solid, 0 is not there). */
export type ColorPickerResult = { rgb: Rgb; alpha: number };

export type PickColorOptions = {
  /** The words over the picker. Defaults to "Pick a color". */
  title?: string;
  /** The color the picker opens on, shown as the "current" color. Defaults to white. */
  value?: Rgb;
  /** Gives the picker a strength control and says how strong the color starts, 0 to 255. Without it the color is always solid (255). */
  alpha?: number;
  /** The named colors shown above the picker. Defaults to a common set. */
  swatches?: ColorSwatch[];
  /** Called as the color changes while the person drags, for a caller that shows the change at once. `pickColor` itself answers when they press OK. */
  onChange?: (result: ColorPickerResult) => void;
};

/** An open request for the color picker (see `pickerChannel`). */
export type ColorPickerRequest = PickRequest<PickColorOptions, ColorPickerResult>;

/** The color picker, which `PickerHost` shows (in `App`) for whatever asks with `pickColor`. */
export const colorPicker = pickerChannel<PickColorOptions, ColorPickerResult>();

/**
 * Opens the color picker and answers with the color the person picked when they press OK, or `null` when they cancel. It is for any part of the
 * app, plugin or not. Asking while the picker is open cancels the one before.
 */
export const pickColor = (options: PickColorOptions = {}) => colorPicker.pick(options);
