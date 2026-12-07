import { splitTone } from '@/src/effects/split-tone';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const splitToneControl = {
  kind: 'slider',
  key: 'action-split-tone',
  label: 'Split Tone',
  assistantPhrases: [
    'split tone',
    'different colors in the shadows and highlights',
    'teal and orange',
    'tint the darks and lights',
    'make the shadows one color and the highlights another',
    'add blue to dark areas and warm color to light areas',
    'give it a two-tone movie color grade',
  ],
  fromText: amountFromText({ slider: 'action-split-tone', description: 'how strong the effect is', min: 0, max: 1 }),
  min: 0,
  max: 1,
  step: 0.01,
  defaultValue: 0.6,
  applyOnSelect: true,
  tool: (photo, [amount]: number[]) => splitTone(photo, amount),
  thumb: photo => splitTone(photo, 1),
} satisfies SliderControl<number>;
