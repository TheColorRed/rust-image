import { thermal } from '@/src/effects/thermal';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const thermalControl = {
  kind: 'slider',
  key: 'action-thermal',
  label: 'Thermal',
  assistantPhrases: [
    'thermal',
    'heat map look',
    'thermal camera',
    'infrared heat colors',
    'heat vision',
    'color the picture like a temperature map',
    'make hot areas yellow and cooler areas purple',
    'give it a heat-camera rainbow effect',
  ],
  fromText: amountFromText({ slider: 'action-thermal', description: 'how strong the effect is', min: 0, max: 1 }),
  min: 0,
  max: 1,
  step: 0.01,
  defaultValue: 1,
  applyOnSelect: true,
  tool: (photo, [amount]: number[]) => thermal(photo, amount),
  thumb: photo => thermal(photo, 1),
} satisfies SliderControl<number>;
