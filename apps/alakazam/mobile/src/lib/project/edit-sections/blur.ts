import { BlurType, boxBlur, focusBlur, FocusGeometry, gaussianBlur } from '@abra/core/filters';
import { type ImageLike } from '@abra/core/image';
import { owning } from '@/src/lib/native/native-handles';
import { FOCUS_BLUR_KEY } from '@/src/lib/project/edit-sections/keys';
import { EditSection, SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

/** The widest blur around the focus points, as a share of the photo's shorter side, so it looks the same on every photo. */
const FOCUS_BLUR_REACH = 0.06;

/** The numbers of one focus point, as `EllipseHandles` has them: x, y, half width, half height, turn, the sharp part and how strong its blur is. */
export const FOCUS_POINT = 7;

/** A new focus point at `x, y` (shares of the photo): a circle, sharp out to 45% of the way to its edge. */
export const newFocusPoint = (x: number, y: number): number[] => [x, y, 0.8, 0.8, 0, 0.45, 1];

/** The focus points saved after the two sliders. A photo with none yet is focused on its middle. */
export const focusPoints = (values: readonly number[]): number[] => {
  const saved = values.slice(2);
  // Anything that is not whole points (an edit saved with another layout) must not reach the native handles, which refuse it.
  return saved.length > 0 && saved.length % FOCUS_POINT === 0 ? saved : newFocusPoint(0.5, 0.5);
};

/** Keeps the photo sharp around each focus point and blurs the rest, as a camera does. */
const focusOn = (photo: ImageLike, values: number[]) => {
  const points = focusPoints(values);
  const radius = Math.round((Math.min(photo.width(), photo.height()) * FOCUS_BLUR_REACH * values[0]) / 100);
  owning(keep => {
    const base = keep(new FocusGeometry());
    const areas = Array.from({ length: points.length / FOCUS_POINT }, (_, index) => {
      const [x, y, across, down, turn, sharp, strength] = points.slice(index * FOCUS_POINT, (index + 1) * FOCUS_POINT);
      // The library flattens an oval downwards only, so a tall one is a wide one turned a quarter. A half turn of an oval is the same oval.
      const tall = down > across;
      const long = Math.max(across, down);
      const degrees = (turn * 180) / Math.PI + (tall ? 90 : 0);
      const rotation = ((((degrees + 90) % 180) + 180) % 180) - 90;
      const sized = keep(keep(base.withRadius(long)).withSharpness(sharp));
      const shaped = keep(keep(sized.withAspectRatio((1 - Math.min(across, down) / long) / 0.95)).withRotation(rotation));
      return keep(keep(keep(shaped.withCenterX(x)).withCenterY(y)).withStrength(strength));
    });
    const outside = BlurType.Gaussian.new(keep(gaussianBlur(radius)));
    const focused = keep(keep(keep(focusBlur()).withGeometries(areas)).withBlur(outside));
    keep(focused.withDesaturation(values[1] / 100)).applyDeferred(photo);
  });
};

export const blur: EditSection = {
  key: 'section-blur',
  label: 'Blur',
  controls: [
    {
      kind: 'slider',
      key: FOCUS_BLUR_KEY,
      label: 'Focus Blur',
      assistantPhrases: [
        'blur everything except one spot',
        'keep one thing in color and make the rest gray',
        'keep this part sharp and blur the rest',
        'make it look like a camera focused on something',
        'iris blur',
        'depth of field around a point',
      ],
      display: 'tabulated',
      pillFormat: 'plain',
      sliderLabel: ['Blur', 'Gray'],
      min: 0,
      max: 100,
      step: 1,
      defaultValue: [25, 0],
      deferred: true,
      tool: focusOn,
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-gaussian-blur',
      label: 'Blur',
      assistantPhrases: [
        'blur the photo',
        'make it blurry',
        'soft focus',
        'out of focus look',
        'blur it out',
        'make the picture less clear',
        'smooth away the details',
        'give the whole photo a soft look',
      ],
      fromText: amountFromText({
        slider: 'action-gaussian-blur',
        description: 'how blurry',
        min: 0,
        max: 40,
        whole: true,
      }),
      min: 0,
      max: 40,
      step: 1,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (photo, [value], { scale }) => gaussianBlur(value * scale).applyDeferred(photo),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-box-blur',
      label: 'Blur (Sharp Edges)',
      assistantPhrases: [
        'blur but keep edges sharp',
        'smooth blur with hard edges',
        'box blur',
        'blur the inside of shapes without softening their edges',
        'make it pixel-smooth but keep the outlines crisp',
        'apply a blocky soft blur',
        'smooth the picture while preserving crisp shape boundaries',
      ],
      fromText: amountFromText({ slider: 'action-box-blur', description: 'how blurry', min: 0, max: 40, whole: true }),
      min: 0,
      max: 40,
      step: 1,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (photo, [value], { scale }) => boxBlur(value * scale).applyDeferred(photo),
    } satisfies SliderControl<number>,
  ],
};
