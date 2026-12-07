import { colorSplash } from '@/src/effects/color-splash';
import { contrast } from '@abra/core/adjustments';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { colorAreaKey } from '@/src/lib/project/edit-sections/keys';
import { owning } from '@/src/lib/native/native-handles';

export const colorSplashControl = {
  kind: 'slider',
  key: 'action-color-splash',
  label: 'Color Splash',
  assistantPhrases: [
    'color splash',
    'keep one color and make the rest black and white',
    'only the red stays in color',
    'selective color',
    'everything gray except one thing',
    'only one thing in color',
    'turn the rest of the photo black and white and keep one thing in color',
    'keep her dress in color and the rest black and white',
    'everything gray except the person in the middle',
    'leave the yellow car colored and gray everything else',
    'keep selected colors and remove the rest',
    'make the background black and white while the subject stays colorful',
  ],
  display: 'tabulated',
  sliderLabel: ['Color 1', 'Color 2', 'Color 3', 'Range 1', 'Range 2', 'Range 3', 'Faded shades', 'Gray brightness', 'Pop', 'Contrast'],
  pillFormat: [undefined, undefined, undefined, 'plain', 'plain', 'plain', 'plain', 'signed', 'plain', 'plain'],
  min: [0, 0, 0, 5, 5, 5, 0, -100, 0, -100],
  max: [1, 1, 1, 90, 90, 90, 100, 100, 100, 100],
  step: [0.01, 0.01, 0.01, 1, 1, 1, 1, 1, 1, 1],
  defaultValue: [1, 0, 0, 40, 40, 40, 50, 0, 0, 0],
  picker: ['hue', 'hue', 'hue'],
  applyOnSelect: true,
  areaKeys: [colorAreaKey(0), colorAreaKey(1), colorAreaKey(2)],
  tool: (photo, values: number[], context) => {
    const [first, second, third, firstRange, secondRange, thirdRange, shades, grayLight, pop, contrastValue] = values;
    const ranges = [firstRange, secondRange, thirdRange];
    colorSplash(
      photo,
      // A color that is off is left out, but keeps its place so its range and drawn area still match it.
      [first, second, third].flatMap((v, index) =>
        v > 0 ? [{ hue: 360 * (1 - v), range: ranges[index], area: context.areas?.[index] }] : [],
      ),
      { shades: shades / 100, grayLight: grayLight / 100, pop: pop / 100 },
    );
    if (contrastValue !== 0) owning(keep => keep(contrast(contrastValue)).apply(photo));
  },
  thumb: photo => colorSplash(photo, [{ hue: 0, range: 40 }], { shades: 0.5, grayLight: 0, pop: 0 }),
} satisfies SliderControl<number>;
