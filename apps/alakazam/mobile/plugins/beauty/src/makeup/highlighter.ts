import { BlendMode } from '@abra/core/blend';
import { combinedFromText, toolKey, type EditControl, type FromText } from '@alakazam/sdk';
import { applySculpt } from './sculpt';
import { amountOf } from './makeup-from-text';
import { MAKEUP_MODELS, makeupMasks } from './makeup-models';

const KEY = toolKey('slider-highlighter');

// Tints people ask for by name, each a place on the bar (the bar has a stop for each, evenly spaced).
const tints = [
  { label: 'Pearl', color: 'rgb(255,250,245)', at: 0 },
  { label: 'Champagne', color: 'rgb(247,231,206)', at: 0.25 },
  { label: 'Gold', color: 'rgb(234,200,120)', at: 0.5 },
  { label: 'Peach', color: 'rgb(255,190,150)', at: 0.75 },
  { label: 'Rose', color: 'rgb(244,170,180)', at: 1 },
];

/** "A gold glow": the tint is one of the named ones, put on the bar where its swatch is. */
const tintFromText: FromText = {
  settings: [
    { name: 'tint', type: 'choice', description: 'the tint of the glow', options: tints.map(tint => tint.label) },
  ],
  edit: read => {
    const tint = tints.find(each => each.label === read.tint);
    return tint ? { slider: KEY, set: { 0: tint.at } } : undefined;
  },
};

export default function (): EditControl {
  const amount = amountOf(KEY);
  return {
    kind: 'slider',
    key: KEY,
    label: 'Highlighter',
    person: true,
    face: true,
    needsModels: { title: 'Highlighter', roles: MAKEUP_MODELS },
    display: 'tabulated',
    sliderLabel: ['Color', 'Size', 'Spread', 'Strength', 'Softness'],
    min: [0, 0.5, 0, 0, 0],
    max: [1, 1.5, 1, 1, 1],
    step: [0.01, 0.01, 0.01, 0.01, 0.01],
    // Opening the control adds a light glow to the cheekbones, nose, forehead and chin at once. Fan swings each cheek's glow in
    // towards the nose.
    defaultValue: [0, 1, 0, 0.2, 1],
    picker: ['glow', undefined, undefined, undefined, undefined],
    fromText: combinedFromText(
      tintFromText,
      amount('size', 1, 'how big the glow is', 0.5, 1.5),
      amount('spread', 2, "how far each cheek's glow swings in towards the nose"),
      amount('strength', 3, 'how strong the glow is'),
      amount('softness', 4, 'how soft and blended its edges are'),
    ),
    swatches: tints.map(({ label, color, at }) => ({
      label,
      color,
      values: [at, undefined, undefined, undefined, undefined],
    })),
    // The AI finds the face once, when the control opens; dragging only changes how it looks.
    preload: makeupMasks,
    layer: {
      blend: BlendMode.Screen,
      opacity: ([, , , strength]) => strength,
      paint: (sheet, [tint, size, fan = 0, , softness]: number[], context) =>
        applySculpt('highlighter', sheet, softness, size, tint, context, fan),
    },
  };
}
