import { vignette } from '@/src/effects/vignette';
import { autoColor, autoTone, grayscale, invert, posterize, threshold } from '@abra/core/adjustments';
import { EditSection, SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const effects: EditSection = {
  key: 'section-effects',
  label: 'Effects',
  previewThumbnails: true,
  controls: [
    {
      kind: 'action',
      key: 'action-grayscale',
      label: 'Black & White',
      examples: ['black and white', 'make it grayscale', 'remove all color', 'monochrome', 'make the whole photo black and white'],
      deferred: true,
      thumb: photo => grayscale().apply(photo),
      tool: photo => grayscale().applyDeferred(photo),
    },
    {
      kind: 'action',
      key: 'action-invert',
      label: 'Flip Colors',
      examples: ['invert the colors', 'negative', 'make it look like a film negative', 'flip the colors'],
      deferred: true,
      thumb: photo => invert().apply(photo),
      tool: photo => invert().applyDeferred(photo),
    },
    {
      kind: 'action',
      key: 'action-auto-tone',
      label: 'Auto Fix',
      examples: ['fix it automatically', 'auto fix', 'make it look better', 'one tap fix', 'auto enhance'],
      tool: photo => autoTone().apply(photo),
      thumb: photo => autoTone().apply(photo),
    },
    {
      kind: 'action',
      key: 'action-auto-color',
      label: 'Auto Colors',
      examples: ['fix the colors automatically', 'the colors look off', 'remove a color cast', 'auto white balance', 'the photo has a yellow or blue tint', 'fix the color tint'],
      tool: photo => autoColor().apply(photo),
      thumb: photo => autoColor().apply(photo),
    },
    {
      kind: 'slider',
      key: 'action-threshold',
      label: 'Black & White Only',
      examples: ['pure black and white with no gray', 'make it look like a stencil', 'high contrast black and white', 'two tone'],
      max: 255,
      defaultValue: 128,
      deferred: true,
      tool: (photo, [value]) => threshold(value).applyDeferred(photo),
      thumb: photo => threshold(128).apply(photo),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-vignette',
      label: 'Vignette',
      examples: ['darken the edges', 'add a vignette', 'dark corners', 'focus attention on the middle'],
      fromText: amountFromText({ slider: 'action-vignette', description: 'how dark the edges get', min: 0, max: 100 }),
      applyOnSelect: false,
      tool: (photo, [value]) => vignette(photo, value / 100),
      thumb: photo => vignette(photo, 1),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-posterize',
      label: 'Flat Colors',
      examples: ['fewer colors', 'posterize', 'flat blocks of color', 'make it look like a screen print'],
      fromText: {
        settings: [{ name: 'colors', type: 'number', description: 'how many colors each channel keeps; fewer is flatter', min: 2, max: 10 }],
        edit: read => (typeof read.colors === 'number' ? { slider: 'action-posterize', value: Math.round(read.colors) } : undefined),
      },
      max: 10,
      defaultValue: 5,
      deferred: true,
      tool: (photo, [value]) => posterize(value).applyDeferred(photo),
      thumb: photo => posterize(5).apply(photo),
    } satisfies SliderControl<number>,
  ],
};
