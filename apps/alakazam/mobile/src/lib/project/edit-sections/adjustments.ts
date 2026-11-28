import { highlightsShadows } from '@/src/effects/highlights-shadows';
import { brightness, contrast, exposure, saturation, vibrance } from '@abra/core/adjustments';
import { EditSection, SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';
import { owning } from '@/src/lib/native/native-handles';

export const adjustments: EditSection = {
  key: 'section-adjustments',
  label: 'Adjustments',
  previewThumbnails: true,
  controls: [
    {
      kind: 'slider',
      key: 'action-brightness',
      label: 'Brightness',
      examples: ['make it brighter', 'the photo is too dark', 'darken the picture', 'brighten the whole photo', 'decrease the brightness', 'increase the brightness', 'make it darker'],
      fromText: {
        settings: [
          { name: 'amount', type: 'number', description: 'how much brighter (positive) or darker (negative), in percent', min: -100, max: 100 },
        ],
        edit: read => (typeof read.amount === 'number' ? { slider: 'action-brightness', value: read.amount } : undefined),
      },
      min: -100,
      max: 100,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (image, [value]) => owning(keep => keep(brightness(value)).applyDeferred(image)),
      thumb: image => owning(keep => keep(brightness(100)).apply(image)),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-contrast',
      label: 'Contrast',
      examples: ['more contrast', 'the photo looks flat', 'make the darks darker and the lights lighter', 'less contrast', 'give the photo more punch', 'the picture looks dull and gray'],
      fromText: amountFromText({ slider: 'action-contrast', description: 'how much more (positive) or less (negative) contrast', min: -100, max: 100, signed: true }),
      min: -100,
      max: 100,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (image, [value]) => owning(keep => keep(contrast(value)).applyDeferred(image)),
      thumb: image => owning(keep => keep(contrast(100)).apply(image)),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-highlights-shadows',
      label: 'Bright & Dark Areas',
      examples: ['bring back detail in the shadows', 'the sky is too bright', 'lighten the dark parts', 'recover blown out highlights', 'the shadows are too dark to see', 'show what is hidden in the dark parts'],
      fromText: {
        settings: [
          { name: 'bright', type: 'number', description: 'how much lighter (positive) or darker (negative) the bright areas get, in percent', min: -100, max: 100 },
          { name: 'dark', type: 'number', description: 'how much lighter (positive) or darker (negative) the dark areas get, in percent', min: -100, max: 100 },
        ],
        edit: read => {
          const set: Record<number, number> = {};
          if (typeof read.bright === 'number') set[0] = read.bright;
          if (typeof read.dark === 'number') set[1] = read.dark;
          return Object.keys(set).length ? { slider: 'action-highlights-shadows', set } : undefined;
        },
      },
      sliderLabel: ['Bright Areas', 'Dark Areas'],
      max: [100, 100],
      min: [-100, -100],
      defaultValue: [0, 0],
      applyOnSelect: false,
      tool: (image, [highlights, shadows]) => highlightsShadows(image, highlights, shadows),
      thumb: image => highlightsShadows(image, 100, 100),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-saturation',
      label: 'Colorfulness',
      examples: ['more colorful', 'make the colors stronger', 'the colors look dull', 'less color', 'saturation', 'decrease the saturation', 'reduce the colors'],
      fromText: amountFromText({ slider: 'action-saturation', description: 'how much more (positive) or less (negative) colorful', min: -100, max: 100, signed: true }),
      min: -100,
      max: 100,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (image, [value]) => owning(keep => keep(saturation(value)).applyDeferred(image)),
      thumb: image => owning(keep => keep(saturation(100)).apply(image)),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-exposure',
      display: 'tabulated',
      label: 'Light',
      examples: ['the photo is underexposed', 'too much light', 'exposure', 'make it look like more light came in'],
      fromText: amountFromText({ slider: 'action-exposure', description: 'how much more (positive) or less (negative) light', min: -5, max: 5, signed: true, at: 0 }),
      sliderLabel: ['Overall', 'Middle Areas', 'Dark Areas'],
      min: [-5, 0, -1],
      max: [5, 3, 1],
      step: [0.1, 0.1, 0.1],
      defaultValue: [0, 1, 0],
      applyOnSelect: false,
      deferred: true,
      tool: (image, [exp, gamma, offset]) =>
        owning(keep => keep(keep(keep(exposure(exp)).withGamma(gamma)).withOffset(offset)).applyDeferred(image)),
      thumb: image => owning(keep => keep(keep(keep(exposure(5)).withGamma(1.0)).withOffset(0.0)).apply(image)),
    } satisfies SliderControl<number>,
    {
      kind: 'slider',
      key: 'action-vibrance',
      label: 'Boost Color',
      examples: ['make the colors pop', 'boost the dull colors', 'vibrance', 'richer colors without overdoing skin'],
      fromText: amountFromText({ slider: 'action-vibrance', description: 'how much to boost (positive) or mute (negative) the dull colors', min: -100, max: 100, signed: true }),
      min: -100,
      max: 100,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (image, [value]) => owning(keep => keep(vibrance(value)).applyDeferred(image)),
      thumb: image => owning(keep => keep(vibrance(100)).apply(image)),
    } satisfies SliderControl<number>,
  ],
};
