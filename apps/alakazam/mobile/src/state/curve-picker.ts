import { pickerChannel, type PickRequest } from '@/src/state/picker-channel';

/** A curve as it is edited: points `[x, y]`, with `x` the place along it from 0 (the start) to 1 (the end) and `y` the value, from the editor's `min` to `max`. Never empty. */
export type CurveValue = [number, number][];

/** A named shape the editor offers to start from. */
export type CurvePreset = { label: string; value: CurveValue };

export type PickCurveOptions = {
  /** The words over the editor. Defaults to "Edit the curve". */
  title?: string;
  /** The curve the editor opens on. */
  value: CurveValue;
  /** The lowest and highest value the editor shows and a point can have. */
  min: number;
  max: number;
  /** Shapes to start from, shown above the curve. */
  presets?: CurvePreset[];
  /** Called as the curve changes, for a caller that shows the change at once. `pickCurve` itself answers when they press OK. */
  onChange?: (value: CurveValue) => void;
};

/** An open request for the editor (see `pickerChannel`). */
export type CurvePickerRequest = PickRequest<PickCurveOptions, CurveValue>;

/** The curve editor, which `PickerHost` shows (in `App`) for whatever asks with `pickCurve`. */
export const curvePicker = pickerChannel<PickCurveOptions, CurveValue>();

/** Opens the curve editor and answers with the curve the person made on OK, or `null` on Cancel. Asking while it is open cancels the one before. */
export const pickCurve = (options: PickCurveOptions) => curvePicker.pick(options);
