import { despeckle, median } from '@abra/core/filters';
import { EditSection, SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const cleanup: EditSection = {
  key: 'section-cleanup',
  label: 'Cleanup',
  controls: [
    {
      kind: 'slider',
      key: 'action-median',
      label: 'Smooth Noise',
      assistantPhrases: [
        'remove noise',
        'the photo is grainy',
        'smooth out grain',
        'reduce noise from low light',
        'denoise',
        'clean up the grain in this low-light photo',
        'make the speckled texture smoother',
        'remove the fuzzy dots from the picture',
        'my dark photo is covered in fuzzy speckles and grain',
        'remove the grainy pixel noise from this night shot',
        'smooth the noisy specks without sharpening the picture',
      ],
      fromText: amountFromText({
        slider: 'action-median',
        description: 'how much grain or noise to smooth away',
        min: 0,
        max: 8,
        whole: true,
      }),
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
      assistantPhrases: [
        'remove dust',
        'clean up specks',
        'tiny white spots on an old scan',
        'remove scratches and dust',
        'clean marks off the old photo',
        'remove white flecks',
        'fix a dusty scanned picture',
      ],
      deferred: true,
      tool: photo => despeckle(1, 13).applyDeferred(photo),
    },
  ],
};
