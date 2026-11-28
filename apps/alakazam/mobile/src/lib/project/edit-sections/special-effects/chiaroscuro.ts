import { chiaroscuro } from '@/src/effects/chiaroscuro';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const chiaroscuroControl = {
  kind: 'slider',
  key: 'action-chiaroscuro',
  label: 'Chiaroscuro',
  examples: ['chiaroscuro', 'strong light and shadow like a painting', 'dramatic Renaissance lighting', 'deep shadows with a spotlight'],
  fromText: amountFromText({ slider: 'action-chiaroscuro', description: 'how strong the effect is', min: 0, max: 1, at: 0 }),
  sliderLabel: ['Strength', 'Color'],
  min: [0, 0],
  max: [1, 1],
  step: [0.001, 0.001],
  defaultValue: [0.5, 1],
  swatches: [
    { label: 'Color', color: '#d9a88a', values: [undefined, 1] },
    { label: 'Black and white', color: '#7a7a7a', values: [undefined, 0] },
  ],
  applyOnSelect: true,
  tool: (photo, [amount, color]) => chiaroscuro(photo, amount, color),
  thumb: photo => chiaroscuro(photo, 1),
} satisfies SliderControl<number>;
