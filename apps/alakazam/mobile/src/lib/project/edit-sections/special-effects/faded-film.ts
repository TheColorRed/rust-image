import { fadedFilm } from '@/src/effects/faded-film';
import { SliderControl } from '@/src/lib/project/edit-sections';
import { amountFromText } from '@/src/lib/project/edit-sections/from-text';

export const fadedFilmControl = {
  kind: 'slider',
  key: 'action-faded-film',
  label: 'Faded Film',
  assistantPhrases: [
    'faded film',
    'old film look',
    'like a disposable camera',
    'expired film',
    'analog film look',
    'film grain look',
    'make it look like an old developed photograph',
    'add faded analog camera colors',
    'give the picture warm grainy throwback film tones',
  ],
  fromText: amountFromText({
    slider: 'action-faded-film',
    description: 'how strong the effect is',
    min: 0,
    max: 1,
    at: 0,
  }),
  display: 'tabulated',
  sliderLabel: ['Strength', 'Warmth', 'Fade'],
  pillFormat: ['percent', 'signed', 'percent'],
  min: [0, 0, 0],
  max: [1, 1, 1],
  step: [0.01, 0.01, 0.01],
  defaultValue: [1, 0.5, 0.5],
  applyOnSelect: true,
  tool: (photo, [strength, warmth, fade]: number[]) => fadedFilm(photo, strength, warmth, fade),
  thumb: photo => fadedFilm(photo, 1, 0.5, 0.5),
} satisfies SliderControl<number>;
