import { boxBlur, gaussianBlur } from '@abra/core/filters';
import { EditSection, SliderControl } from "@/src/lib/project/edit-sections";
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const blur: EditSection = {
  key: 'section-blur',
  label: 'Blur',
  controls: [
    {
      kind: 'slider',
      key: 'action-gaussian-blur',
      label: 'Blur',
      examples: ['blur the photo', 'make it blurry', 'soft focus', 'out of focus look'],
      fromText: amountFromText({ slider: 'action-gaussian-blur', description: 'how blurry', min: 0, max: 40, whole: true }),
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
      examples: ['blur but keep edges sharp', 'smooth blur with hard edges', 'box blur'],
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
