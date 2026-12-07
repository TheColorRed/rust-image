import { BlendMode } from '@abra/core/blend';
import { colorFromText, combinedFromText, swatchesOf, toolKey, type EditControl } from '@alakazam/sdk';
import { applyEyeMakeup } from './eye-makeup';
import { faceColors } from './face-colors';
import { colorSizeStrengthFromText } from './makeup-from-text';
import { MAKEUP_MODELS, makeupMasks } from './makeup-models';

/** How a color is laid on the sliders: its hue, and how vivid and how bright (Size and Strength are kept). */
const colorValues = (hue: number, saturation: number, brightness: number) => [
  hue,
  undefined,
  undefined,
  saturation,
  brightness,
];

export default function (): EditControl {
  return {
    kind: 'slider',
    key: toolKey('slider-eyeshadow'),
    label: 'Eyeshadow',
    person: true,
    face: true,
    needsModels: { title: 'Eyeshadow', roles: MAKEUP_MODELS },
    display: 'tabulated',
    sliderLabel: ['Color', 'Size', 'Strength', 'Colorfulness', 'Brightness'],
    min: [0, 0.3, 0, 0, 0],
    max: [1, 3, 1, 1, 1],
    step: [0.01, 0.01, 0.01, 0.01, 0.01],
    defaultValue: [1 - 24 / 360, 1, 0.8, 0.8, 0.8],
    picker: ['hue', undefined, undefined, undefined, undefined],
    swatches: swatchesOf(faceColors, colorValues),
    fromText: combinedFromText(
      colorFromText({
        slider: toolKey('slider-eyeshadow'),
        description: 'the color of the eyeshadow',
        values: colorValues,
      }),
      ...colorSizeStrengthFromText(toolKey('slider-eyeshadow'), 'eyeshadow'),
    ),
    preload: makeupMasks,
    layer: {
      blend: BlendMode.Color,
      opacity: ([, , strength]) => strength,
      paint: (sheet, [hue, fullness, , saturation, brightness]: number[], context) =>
        applyEyeMakeup('eyeshadow', sheet, hue, saturation, brightness, fullness, context),
    },
  };
}
