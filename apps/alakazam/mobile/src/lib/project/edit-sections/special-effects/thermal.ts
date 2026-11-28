import { thermal } from '@/src/effects/thermal';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const thermalControl = {
  kind: 'slider',
  key: 'action-thermal',
  label: 'Thermal',
  examples: ['thermal', 'heat map look', 'thermal camera', 'infrared heat colors'],
  fromText: amountFromText({ slider: 'action-thermal', description: 'how strong the effect is', min: 0, max: 1 }),
  min: 0,
  max: 1,
  step: 0.01,
  defaultValue: 1,
  applyOnSelect: true,
  tool: (photo, [amount]: number[]) => thermal(photo, amount),
  thumb: photo => thermal(photo, 1),
} satisfies SliderControl<number>;
