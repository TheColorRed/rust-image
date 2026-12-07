import { BlendMode } from '@abra/core/blend';
import { combinedFromText, toolKey, type EditControl } from '@alakazam/sdk';
import { amountOf } from './makeup-from-text';
import { MAKEUP_MODELS, makeupMasks } from './makeup-models';
import { applySculpt } from './sculpt';

export default function (): EditControl {
  const amount = amountOf(toolKey('slider-contour'));
  return {
    kind: 'slider',
    key: toolKey('slider-contour'),
    label: 'Face Shaping',
    person: true,
    face: true,
    needsModels: { title: 'Face Shaping', roles: MAKEUP_MODELS },
    // First the shade of the shadow (a bar from a light tan to a dark brown), then how much, how soft it is, how big and how much the hollow fans out towards the mouth.
    display: 'tabulated',
    sliderLabel: ['Shade', 'Size', 'Spread', 'Strength', 'Softness'],
    min: [0, 0.5, 0, 0, 0],
    max: [1, 1.5, 1, 1, 1],
    step: [0.01, 0.01, 0.01, 0.01, 0.01],
    // Opening the control adds a soft shade under the cheekbones and beside the nose at once.
    defaultValue: [0.5, 1.5, 0, 0.2, 1],
    picker: ['shade', undefined, undefined, undefined, undefined],
    fromText: combinedFromText(
      amount('shade', 0, 'how dark the contour shadow is, from a light tan to a dark brown'),
      amount('size', 1, 'how big the contour shadows are', 0.5, 1.5),
      amount('spread', 2, 'how far the hollow under the cheekbones fans out towards the mouth'),
      amount('strength', 3, 'how strong the contour shadows are'),
      amount('softness', 4, 'how soft and blended their edges are'),
    ),
    // The AI finds the face once, when the control opens; dragging only changes how it looks.
    preload: makeupMasks,
    layer: {
      blend: BlendMode.Multiply,
      opacity: ([, , , strength]) => strength,
      paint: (sheet, [shade, size, fan = 0, , softness]: number[], context) =>
        applySculpt('contour', sheet, softness, size, shade, context, fan),
    },
  };
}
