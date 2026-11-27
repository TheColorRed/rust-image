import { colorSplash } from '@/src/effects/color-splash';
import { contrast } from '@abra/core/adjustments';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { colorAreaKey } from '@/src/lib/project/edit-sections/keys';
import { owning } from '@/src/lib/native/native-handles';

export const colorSplashControl = {
  kind: 'slider',
  key: 'action-color-splash',
  label: 'Color Splash',
  examples: ['color splash', 'keep one color and make the rest black and white', 'only the red stays in color', 'selective color', 'everything gray except one thing', 'only one thing in color', 'turn the rest of the photo black and white and keep one thing in color', 'keep her dress in color and the rest black and white', 'everything gray except the person in the middle'],
  display: 'tabulated',
  sliderLabel: ['Color 1', 'Color 2', 'Color 3', 'Range', 'Contrast'],
  pillFormat: [undefined, undefined, undefined, 'plain', 'plain'],
  min: [0, 0, 0, 5, -100],
  max: [1, 1, 1, 90, 100],
  step: [0.01, 0.01, 0.01, 1, 1],
  defaultValue: [1, 0, 0, 40, 0],
  picker: ['hue', 'hue', 'hue', undefined, undefined],
  applyOnSelect: true,
  areaKeys: [colorAreaKey(0), colorAreaKey(1), colorAreaKey(2)],
  tool: (photo, [first, second, third, range, contrastValue]: number[], context) => {
    colorSplash(
      photo,
      // A color that is off is left out, but keeps its place so its drawn area still matches it.
      [first, second, third].flatMap((v, index) =>
        v > 0 ? [{ hue: 360 * (1 - v), area: context.areas?.[index] }] : [],
      ),
      range,
    );
    if (contrastValue !== 0) owning(keep => keep(contrast(contrastValue)).apply(photo));
  },
  thumb: photo => colorSplash(photo, [{ hue: 0 }], 40),
} satisfies SliderControl<number>;
