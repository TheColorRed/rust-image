import { smooth } from '@abra/core/filters';
import { EditSection } from '@/src/lib/project/edit-sections';

export const detail: EditSection = {
  key: 'section-detail',
  label: 'Detail',
  previewThumbnails: true,
  controls: [
    {
      kind: 'action',
      key: 'action-smooth',
      label: 'Soften',
      assistantPhrases: [
        'soften the photo',
        'make it less harsh',
        'gentle softening',
        'less sharp',
        'smooth the rough detail',
        'take the edge off the picture',
        'make the texture gentler',
      ],
      deferred: true,
      tool: photo => smooth().applyDeferred(photo),
      thumb: photo => smooth().apply(photo),
    },
  ],
};
