import { cyanotype } from '@/src/effects/cyanotype';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const cyanotypeControl = {
  kind: 'slider',
  key: 'action-cyanotype',
  label: 'Cyanotype',
  assistantPhrases: [
    'cyanotype',
    'blueprint look',
    'blue and white old print',
    'blue photo',
    'make it look printed in dark and light blue ink',
    'give the picture an old architectural blueprint style',
    'turn the photo into a blue sun-print',
  ],
  fromText: amountFromText({ slider: 'action-cyanotype', description: 'how strong the effect is', min: 0, max: 1 }),
  min: 0,
  max: 1,
  step: 0.01,
  defaultValue: 1,
  applyOnSelect: true,
  tool: (photo, [amount]: number[]) => cyanotype(photo, amount),
  thumb: photo => cyanotype(photo, 1),
} satisfies SliderControl<number>;
