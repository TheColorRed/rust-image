import { despeckle, median } from '@abra/core/filters';
import { EditSection, SliderControl } from "@/src/lib/project/edit-sections";
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const cleanup: EditSection = {
  key: 'section-cleanup',
  label: 'Cleanup',
  controls: [
    {
      kind: 'slider',
      key: 'action-median',
      label: 'Smooth Noise',
      examples: ['remove noise', 'the photo is grainy', 'smooth out grain', 'reduce noise from low light'],
      fromText: amountFromText({ slider: 'action-median', description: 'how much grain or noise to smooth away', min: 0, max: 8, whole: true }),
      min: 0,
      max: 8,
      step: 1,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (photo, [value], { scale }) => median(value * scale).applyDeferred(photo),
    } satisfies SliderControl<number>,
    {
      kind: 'action',
      key: 'action-despeckle',
      label: 'Remove Dust',
      examples: ['remove dust', 'clean up specks', 'tiny white spots on an old scan', 'remove scratches and dust'],
      deferred: true,
      tool: photo => despeckle(1, 13).applyDeferred(photo),
    },
  ],
};
