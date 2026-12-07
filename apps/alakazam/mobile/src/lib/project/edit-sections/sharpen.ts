import { sharpen as sharpenFilter } from '@abra/core/filters';
import { owning } from '@/src/lib/native/native-handles';
import { EditSection, SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

/** The slider goes from 0 to 100; the filter's amount is a hundredth of it, so 25 is the filter's own default. */
export const sharpen: EditSection = {
  key: 'section-sharpen',
  label: 'Sharpen',
  previewThumbnails: true,
  controls: [
    {
      kind: 'slider',
      key: 'action-sharpen',
      label: 'Sharpen',
      assistantPhrases: [
        'sharpen',
        'the photo is blurry, make it sharper',
        'more detail',
        'crisper edges',
        'crisp it up',
        'make it hd',
        'make it clearer',
        'bring the edges into focus',
        'make the picture look less soft',
        'add crisp detail to the photo',
      ],
      fromText: amountFromText({ slider: 'action-sharpen', description: 'how much sharper', min: 0, max: 100 }),
      min: 0,
      max: 100,
      step: 1,
      defaultValue: 0,
      applyOnSelect: false,
      deferred: true,
      tool: (photo, [value]) =>
        owning(keep => keep(keep(sharpenFilter()).withAmount(value / 100)).applyDeferred(photo)),
      thumb: photo => owning(keep => keep(sharpenFilter()).apply(photo)),
    } satisfies SliderControl<number>,
  ],
};
