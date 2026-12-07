import { bleachBypass } from '@/src/effects/bleach-bypass';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const bleachBypassControl = {
  kind: 'slider',
  key: 'action-bleach-bypass',
  label: 'Bleach Bypass',
  assistantPhrases: [
    'bleach bypass',
    'gritty desaturated movie look',
    'harsh silver film look',
    'war movie look',
    'gritty cinematic look',
    'give it strong muted movie contrast',
    'make it look rough silver and grainy',
    'add a harsh low-color film style',
  ],
  fromText: amountFromText({ slider: 'action-bleach-bypass', description: 'how strong the effect is', min: 0, max: 1 }),
  min: 0,
  max: 1,
  step: 0.01,
  defaultValue: 0.6,
  applyOnSelect: true,
  tool: (photo, [amount]: number[]) => bleachBypass(photo, amount),
  thumb: photo => bleachBypass(photo, 1),
} satisfies SliderControl<number>;
