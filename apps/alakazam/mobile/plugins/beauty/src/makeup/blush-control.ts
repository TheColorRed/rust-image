import { BlendMode } from '@abra/core/blend';
import { colorFromText, combinedFromText, swatchesOf, toolKey, type EditControl } from '@alakazam/sdk';
import { applyBlush } from './blush';
import { faceColors } from './face-colors';
import { amountOf } from './makeup-from-text';
import { MAKEUP_MODELS, makeupMasks } from './makeup-models';

/** How a color is laid on the sliders: its hue, and how vivid and how bright (Size, Strength and Softness are kept). */
const colorValues = (hue: number, saturation: number, brightness: number) => [
  hue,
  undefined,
  undefined,
  undefined,
  saturation,
  brightness,
];

export default function (): EditControl {
  const key = toolKey('slider-blush');
  const amount = amountOf(key);
  return {
    kind: 'slider',
    key,
    label: 'Blush',
    person: true,
    face: true,
    needsModels: { title: 'Blush', roles: MAKEUP_MODELS },
    // First the color, then how much, how soft it is and how wide, and for a custom color how vivid and bright.
    display: 'tabulated',
    sliderLabel: ['Color', 'Size', 'Strength', 'Softness', 'Colorfulness', 'Brightness'],
    min: [0, 0.5, 0, 0, 0, 0],
    max: [1, 3, 1, 1, 1, 1],
    step: [0.01, 0.01, 0.01, 0.01, 0.01, 0.01],
    // Opening the control puts a soft pink on the cheeks at once, so there is something to change.
    defaultValue: [1 - 350 / 360, 2, 0.4, 1, 0.8, 0.8],
    picker: ['hue', undefined, undefined, undefined, undefined, undefined],
    swatches: swatchesOf(faceColors, colorValues),
    // Every slider can be set from words; the amounts come after the color so "pink, but more vivid" keeps the vividness asked for.
    fromText: combinedFromText(
      colorFromText({ slider: key, description: 'the color of the blush', values: colorValues }),
      amount('size', 1, 'how far the blush spreads over the cheeks', 0.5, 3),
      amount('strength', 2, 'how strong or opaque the blush is'),
      amount('softness', 3, 'how soft and blended its edges are'),
      amount('colorfulness', 4, 'how vivid the blush color is'),
      amount('brightness', 5, 'how light the blush color is'),
    ),
    // The AI finds the face once, when the control opens; dragging only changes how the blush looks.
    preload: makeupMasks,
    layer: {
      blend: BlendMode.Color,
      opacity: ([, , strength]) => strength,
      paint: (sheet, [hue, size, , softness, saturation, brightness]: number[], context) =>
        applyBlush(sheet, hue, softness, size, saturation, brightness, context),
    },
  };
}
