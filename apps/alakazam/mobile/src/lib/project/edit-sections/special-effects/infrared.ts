import { infrared } from '@/src/effects/infrared';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const infraredControl = {
  kind: 'slider',
  key: 'action-infrared',
  label: 'Infrared',
  assistantPhrases: [
    'infrared',
    'white trees like infrared film',
    'surreal infrared look',
    'IR photo',
    'make leaves turn bright white and dreamy',
    'give it an invisible-light camera look',
    'add a surreal false-color infrared effect',
  ],
  fromText: amountFromText({ slider: 'action-infrared', description: 'how strong the effect is', min: 0, max: 1 }),
  min: 0,
  max: 1,
  step: 0.01,
  defaultValue: 0,
  picker: 'infrared',
  tool: (photo, [value]) => infrared(photo, value),
  thumb: photo => infrared(photo, 0),
} satisfies SliderControl<number>;
