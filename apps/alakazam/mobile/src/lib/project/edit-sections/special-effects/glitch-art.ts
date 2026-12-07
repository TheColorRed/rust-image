import { glitchArt } from '@/src/effects/glitch-art';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const glitchArtControl = {
  kind: 'slider',
  key: 'action-glitch-art',
  label: 'Glitch Art',
  assistantPhrases: [
    'glitch',
    'make it look broken like a glitchy screen',
    'digital distortion',
    'VHS glitch',
    'datamosh',
    'damaged old videotape look',
    'shift colored lines like a damaged video',
    'make the picture flicker and tear apart',
    'add a corrupted computer-screen effect',
  ],
  fromText: amountFromText({
    slider: 'action-glitch-art',
    description: 'how strong the effect is',
    min: 0,
    max: 1,
    at: 0,
  }),
  sliderLabel: ['Strength', 'Horizontal', 'Vertical'],
  display: 'tabulated',
  min: [0, -20, -20],
  max: [1, 20, 20],
  step: [0.01, 1, 1],
  defaultValue: [1, -10, 0],
  applyOnSelect: true,
  tool: (photo, [strength, offsetX, offsetY]) => glitchArt(photo, strength, offsetX, offsetY),
  thumb: photo => glitchArt(photo, 1, -5, 0),
} satisfies SliderControl<number>;
