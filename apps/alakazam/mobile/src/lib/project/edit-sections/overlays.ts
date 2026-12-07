import {
  GRADIENT_AREA,
  GRADIENT_AT,
  GRADIENT_BLENDS,
  GRADIENT_CUSTOM,
  GRADIENT_LOOKS,
  GRADIENT_STRENGTH,
  PHOTO_HARMONIES,
  gradientFromPhoto,
  gradientOverlay,
  gradientValues,
  withCustomGradient,
} from '@/src/effects/gradient-overlay';
import {
  STRIPE_PLACE_DEFAULTS,
  STRIPE_AT,
  STRIPE_DEFAULTS,
  STRIPE_LOOKS,
  STRIPE_WORDS,
  decodeWords,
  stripeOverlay,
  stripeValues,
  withWords,
} from '@/src/effects/stripe-overlay';
import { type ImageLike } from '@abra/core/image';
import Type from 'lucide-react-native/icons/type';
import Image from 'lucide-react-native/icons/image';
import Mountain from 'lucide-react-native/icons/mountain';
import Palette from 'lucide-react-native/icons/palette';
import Pipette from 'lucide-react-native/icons/pipette';
import User from 'lucide-react-native/icons/user';
import { subjectMask } from '@/src/lib/ai/subject';
import { gradientChoiceRequested, stripeTextRequested } from '@/src/state/commands';
import {
  EditSection,
  MixedControl,
  SliderControl,
  type FromText,
  type ToolContext,
} from '@/src/lib/project/edit-sections';
import {
  GRADIENT_KEY,
  GRADIENT_SETTINGS_KEY as SETTINGS_KEY,
  STRIPE_KEY,
  STRIPE_SETTINGS_KEY,
} from '@/src/lib/project/edit-sections/keys';

/** How far apart, as a share of the photo, the two ends of a gradient read from words must be to be used. */
const MIN_HANDLE_GAP = 0.1;

/**
 * A gradient from words: "a gradient from red to blue" or "red at the top left to purple at the bottom right". The colors are spread evenly
 * along it, fully strong, and the places are where its two handles go. What was not said keeps what the gradient has now.
 */
const gradientFromText: FromText = {
  settings: [
    { name: 'colors', type: 'colors', description: 'the colors of the gradient, from the first color to the last' },
    { name: 'start', type: 'point', description: 'where on the photo the first color is' },
    { name: 'end', type: 'point', description: 'where on the photo the last color is' },
  ],
  edit: (read, current) => {
    const saved = current(SETTINGS_KEY);
    let values = gradientValues(Array.isArray(saved) ? saved : []);
    let start = Array.isArray(read.start) && read.start.length === 2 ? (read.start as [number, number]) : undefined;
    let end = Array.isArray(read.end) && read.end.length === 2 ? (read.end as [number, number]) : undefined;
    // A small model asked for places the person never named puts both ends in the same spot (the middle). Ends that close make no
    // gradient, only the first color, so the handles stay where they are and only the colors change.
    if (start && end && Math.hypot(start[0] - end[0], start[1] - end[1]) < MIN_HANDLE_GAP) start = end = undefined;
    if (start) [values[GRADIENT_AT.startX], values[GRADIENT_AT.startY]] = start;
    if (end) [values[GRADIENT_AT.endX], values[GRADIENT_AT.endY]] = end;
    const colors = Array.isArray(read.colors) ? (read.colors as string[]) : [];
    if (colors.length > 0) {
      const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
      const spread = colors.length === 1 ? [colors[0], colors[0]] : colors;
      values = withCustomGradient(values, {
        colors: spread.map((color, index) => ({ at: index / (spread.length - 1), color: rgb(color) })),
        alphas: [
          { at: 0, alpha: 255 },
          { at: 1, alpha: 255 },
        ],
      });
    }
    return start || end || colors.length > 0 ? { slider: SETTINGS_KEY, value: values } : undefined;
  },
};

/** Things people lay over their photo. The gradient is the first. */
export const gradientControl: MixedControl = {
  kind: 'mixed',
  key: GRADIENT_KEY,
  label: 'Gradient',
  fromText: gradientFromText,
  assistantPhrases: [
    'make a gradient',
    'add a color gradient over the photo',
    'fade from one color to another',
    'colored overlay that fades',
    'gradient overlay',
    'two colors blending across the photo',
    'a color wash over the picture',
    'blend red into blue across the image',
    'add a colored light that fades away',
    'put a two-color wash over the photo',
  ],
  thumb: photo => gradientOverlay(photo, []),
  tool: (photo, [values], { preloaded }) => gradientOverlay(photo, values, preloaded),
  controls: [
    {
      kind: 'slider',
      key: SETTINGS_KEY,
      label: 'Settings',
      // An array of one, so the control keeps every value it was given (the choices and the handles), not only the slider's.
      sliderLabel: ['Strength'],
      display: 'tabulated',
      pillFormat: ['percent'],
      min: [0],
      max: [1],
      step: [0.01],
      defaultValue: [GRADIENT_STRENGTH],
      applyOnSelect: true,
      // The photo remembers the effect and the GPU draws it, so it is made on the full-size photo and stays sharp when zoomed.
      deferred: true,
      // The cutout of the people, for a gradient that goes only behind them or only on them. It is found once for the photo, kept with the
      // project, and in most cases is already made when the photo opens (see `buildMasks`), so a gradient on the whole photo never waits for it.
      preload: subjectMask,
    } satisfies SliderControl<number>,
    {
      kind: 'picker',
      key: `${GRADIENT_KEY}-look`,
      label: 'Colors',
      selection: 'one',
      commitTo: { slider: SETTINGS_KEY, index: GRADIENT_AT.look },
      after: -1,
      items: [
        ...GRADIENT_LOOKS.map((look, value) => ({
          key: `${GRADIENT_KEY}-look-${value}`,
          label: look.label,
          picture: { kind: 'rendered' as const },
          value,
          // Only the colors change: the strength, the blend and the handles are as the other tabs have them now.
          thumb: (photo: ImageLike, { values = [] }: ToolContext) =>
            gradientOverlay(photo, forThumb(withValue(values, GRADIENT_AT.look, value))),
        })),
        {
          // A gradient from the photo's most colorful color to the color opposite it. Tapping it works them out and saves them as the person's
          // own gradient (which Custom then opens to change), so the colors are kept with the project and never worked out again.
          key: `${GRADIENT_KEY}-look-photo`,
          label: 'From photo',
          picture: { kind: 'icon' as const, icon: Pipette },
          // Opens a row of the color schemes to build the gradient with, each shown on the photo.
          items: PHOTO_HARMONIES.map(({ key, label }) => ({
            key: `${GRADIENT_KEY}-look-photo-${key}`,
            label,
            picture: { kind: 'rendered' as const },
            pick: () => gradientChoiceRequested.next({ kind: 'photo', scheme: key }),
            // The scheme as it would come out on this photo, with the strength, the blend and the handles as they are now.
            thumb: (photo: ImageLike, { values = [] }: ToolContext) => {
              const made = gradientFromPhoto(photo, key);
              gradientOverlay(photo, forThumb(made ? withCustomGradient(values, made) : values));
            },
          })),
        },
        {
          // The person's own gradient. Tapping it opens the gradient editor, which saves the choice when they press OK; the open gradient
          // answers the request (see `GradientHandles`).
          key: `${GRADIENT_KEY}-look-custom`,
          label: 'Customize',
          picture: { kind: 'icon' as const, icon: Palette },
          value: GRADIENT_CUSTOM,
          pick: () => gradientChoiceRequested.next({ kind: 'custom' }),
        },
      ],
    },
    {
      kind: 'picker',
      key: `${GRADIENT_KEY}-blend`,
      label: 'Blend',
      selection: 'one',
      commitTo: { slider: SETTINGS_KEY, index: GRADIENT_AT.blend },
      after: 0,
      items: GRADIENT_BLENDS.map((blend, value) => ({
        key: `${GRADIENT_KEY}-blend-${value}`,
        label: blend.label,
        picture: { kind: 'rendered' as const },
        value,
        thumb: (photo, { values = [] }) =>
          gradientOverlay(photo, forThumb(withValue(values, GRADIENT_AT.blend, value))),
      })),
    },
    {
      kind: 'picker',
      key: `${GRADIENT_KEY}-area`,
      label: 'Area',
      selection: 'one',
      commitTo: { slider: SETTINGS_KEY, index: GRADIENT_AT.area },
      after: 0,
      // Each choice is made by the open gradient, which first asks for the models that find the people when they are not on the device.
      items: (
        [
          ['Whole photo', GRADIENT_AREA.whole, Image],
          ['Background', GRADIENT_AREA.background, Mountain],
          ['People', GRADIENT_AREA.people, User],
        ] as const
      ).map(([label, value, icon]) => ({
        key: `${GRADIENT_KEY}-area-${value}`,
        label,
        picture: { kind: 'icon' as const, icon },
        value,
        pick: () => gradientChoiceRequested.next({ kind: 'area', area: value }),
      })),
    },
  ],
};

/** The values for a thumbnail, which always shows the gradient on the whole photo: it has no cutout of the people to limit it to. */
const forThumb = (values: number[]): number[] => withValue(values, GRADIENT_AT.area, GRADIENT_AREA.whole);

/** `values` with the one at `index` set. A place left empty reads as missing, so `gradientOverlay` uses its default there. */
const withValue = (values: number[], index: number, value: number): number[] => {
  const next = [...values];
  next[index] = value;
  return next;
};

/** A slider of the stripes that holds one share or angle. They are one control each, so the root and the groups under it show them as tabs. */
const stripeSlider = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  defaultValue: number,
  pill: 'percent' | 'plain',
) =>
  ({
    kind: 'slider',
    key: `${STRIPE_KEY}-${key}`,
    label,
    min,
    max,
    step,
    defaultValue,
    pillFormat: pill,
    applyOnSelect: true,
    deferred: true,
  }) satisfies SliderControl<number>;

/**
 * Title bars from words: "add a title that says Summer 2026", "a red title bar saying Day One with Beach Trip under it". The words replace the
 * ones on the stripes and the colors are one of the looks. A title asked for with no sub text hides the sub stripe while it still shows the
 * ready-made words, so "Subtitle" is not left under someone's title.
 */
const stripeFromText: FromText = {
  settings: [
    {
      name: 'title',
      type: 'text',
      description: 'the exact words of the title, the main line, as the person wrote them',
    },
    {
      name: 'subtitle',
      type: 'text',
      description: 'the exact words of the smaller second line under the title, only if the person gave one',
    },
    {
      name: 'look',
      type: 'choice',
      // What each look is, in the words a person uses for it (the order of `STRIPE_LOOKS`).
      description:
        'the colors of the bars, only if the person named a color: Royal is blue, Cherry is red, Sunny is yellow, Orange is orange, Teal is ' +
        'teal, Forest is green, Plum is purple, Mono is white with black letters',
      options: STRIPE_LOOKS.map(look => look.label),
    },
  ],
  edit: (read, current) => {
    const saved = current(STRIPE_SETTINGS_KEY);
    const values = stripeValues(Array.isArray(saved) ? saved : saved === undefined ? [] : [saved]);
    const words = decodeWords(values);
    const said = (setting: unknown) => (typeof setting === 'string' && setting.trim() ? setting.trim() : undefined);
    const title = said(read.title);
    const subtitle = said(read.subtitle);
    const look = STRIPE_LOOKS.findIndex(each => each.label === read.look);
    if (!title && !subtitle && look < 0) return undefined;
    const next = withWords(values, { ...words, title: title ?? words.title, subtitle: subtitle ?? words.subtitle });
    if (look >= 0) next[STRIPE_AT.look] = look;
    if (subtitle) next[STRIPE_AT.showSub] = 1;
    else if (title && words.subtitle === STRIPE_WORDS.subtitle) next[STRIPE_AT.showSub] = 0;
    return { slider: STRIPE_SETTINGS_KEY, value: next };
  },
};

/**
 * Tilted stripes with text on them, like the title cards of a TV show. The text is set in dialogs (see `StripeWordsDialog`). The row shows the
 * text, the colors, Move & Turn (with its Position, Rotation and Sub Align), then the Strength, Size and Padding. The Strength slider holds what
 * the pickers save (the colors, the switches and the text), so a change of text or colors is one step to undo like any other.
 */
export const stripeControl: MixedControl = {
  kind: 'mixed',
  key: STRIPE_KEY,
  label: 'Title Bars',
  assistantPhrases: [
    'add a title',
    'put text on a banner',
    'add a caption bar',
    'write words on the photo',
    'title bar with text',
    'add a title that says Summer Vacation',
    'put a heading on a colored bar',
    'make a poster with a main title and smaller subtitle',
    'add text bands across the photo',
  ],
  fromText: stripeFromText,
  thumb: photo => stripeOverlay(photo, []),
  // The values of each slider, in the order they are found: the position, the angle, the sub stripe's gap and shift, the strength (with what the
  // pickers saved after it), the size and the padding.
  tool: (photo, [[position], [angle], [gap, shift], values, [size], [padding]]) =>
    stripeOverlay(photo, values, { position, angle, gap, shift, size, padding }),
  controls: [
    {
      kind: 'picker',
      key: `${STRIPE_KEY}-text`,
      label: 'Text',
      selection: 'one',
      // Each opens its own dialog, which the open stripes answer; the text is saved when OK is pressed.
      items: [
        {
          key: `${STRIPE_KEY}-text-main`,
          label: 'Main Text',
          picture: { kind: 'icon' as const, icon: Type },
          pick: () => stripeTextRequested.next('main'),
        },
        {
          key: `${STRIPE_KEY}-text-sub`,
          label: 'Sub Text',
          picture: { kind: 'icon' as const, icon: Type },
          pick: () => stripeTextRequested.next('sub'),
        },
      ],
    },
    {
      kind: 'picker',
      key: `${STRIPE_KEY}-look`,
      label: 'Color',
      selection: 'one',
      commitTo: { slider: STRIPE_SETTINGS_KEY, index: STRIPE_AT.look },
      items: STRIPE_LOOKS.map((look, value) => ({
        key: `${STRIPE_KEY}-look-${value}`,
        label: look.label,
        picture: { kind: 'rendered' as const },
        value,
        // Only the colors change: the other settings are as they are now.
        thumb: (photo: ImageLike, { values = [] }: ToolContext) =>
          stripeOverlay(photo, withValue(values, STRIPE_AT.look, value)),
      })),
    },
    {
      kind: 'mixed',
      key: `${STRIPE_KEY}-transform`,
      label: 'Move & Turn',
      controls: [
        stripeSlider('position', 'Position', 0, 1, 0.01, STRIPE_PLACE_DEFAULTS.position, 'percent'),
        stripeSlider('angle', 'Rotation', -45, 45, 1, STRIPE_PLACE_DEFAULTS.angle, 'plain'),
        {
          // Where the sub stripe goes, a tab of Move & Turn. Both are shares of the room it has on the photo, from 0 to 1.
          kind: 'mixed',
          key: `${STRIPE_KEY}-align`,
          label: 'Sub Align',
          controls: [
            {
              kind: 'slider',
              key: `${STRIPE_KEY}-align-settings`,
              label: 'Settings',
              sliderLabel: ['Up/down', 'Left/right'],
              display: 'tabulated',
              pillFormat: ['percent', 'percent'],
              min: [-1, 0],
              max: [1, 1],
              step: [0.01, 0.01],
              defaultValue: [STRIPE_PLACE_DEFAULTS.gap, STRIPE_PLACE_DEFAULTS.shift],
              applyOnSelect: true,
              deferred: true,
            } satisfies SliderControl<number>,
          ],
        },
      ],
    },
    // The photo remembers the effect and the GPU draws it, so it is made on the full-size photo and stays sharp when zoomed.
    {
      ...stripeSlider('strength', 'Strength', 0, 1, 0.01, STRIPE_DEFAULTS.strength, 'percent'),
      key: STRIPE_SETTINGS_KEY,
    },
    stripeSlider('size', 'Size', 0, 1, 0.01, STRIPE_PLACE_DEFAULTS.size, 'percent'),
    stripeSlider('padding', 'Padding', 0, 1, 0.01, STRIPE_PLACE_DEFAULTS.padding, 'percent'),
  ],
};

export const overlays: EditSection = {
  key: 'section-overlays',
  label: 'Overlays',
  previewThumbnails: true,
  controls: [gradientControl, stripeControl],
};
