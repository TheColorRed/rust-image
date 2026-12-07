import type { AiModel } from '@abra/core';
import type { BlendMode } from '@abra/core/blend';
import type { CanvasLike } from '@abra/core/canvas';
import type { ColorLike } from '@abra/core/color';
import type { Rect } from '@abra/core/geometry';
import type { Image, ImageLike } from '@abra/core/image';
import type { MaskLike } from '@abra/core/mask';

/** A stream of values from the editor that a plugin can listen to. */
export type PluginStream<T> = {
  subscribe(listener: (value: T) => void): { unsubscribe(): void };
};
/** Set temporary text for the app's AI pending notice. Set to null to restore its generic text. */
export declare function setAiPendingNotice(value: AiPendingNoticeText | null): void;
/** Prefix a plugin-owned control key with the current plugin ID. */
export declare function toolKey(id: string): string;
/** A local file copied into the plugin's accessible storage by the inspector picker. */
export type PickedFile = {
  /** URI the plugin can use to read the copied file. */
  uri: string;
  /** Original file name, when available. */
  name?: string;
  /** File size in bytes, when available. */
  size?: number | null;
  /** MIME type, when available. */
  mimeType?: string | null;
  /** URI of the original file copy, when provided by the platform. */
  fileCopyUri?: string | null;
};
/** Adds a native image picker to the plugin editor inspector. The callback receives the full list of copied local files each time images are added or removed. */
export declare const inspector: {
  /** Add a file picker. Set `source` to choose where images come from (`'file-system'` by default, `'projects'` for the app's saved projects, whose edited image is picked, or `'both'`), `assets` to say where the plugin's own images are, as one place or several, each a folder (with the folders in it) or a file, named and laid out however the plugin likes (as in `app.assets.list`), which the user can choose from too, with a button for them beside the others (the `uri` of one of them is `file://` and then `app.assets.path` of its file), `multiple` to allow multiple files and `thumbs` to show image thumbnails. */
  filePicker(label: string, options: { source?: 'file-system' | 'projects' | 'both'; assets?: string | string[]; multiple?: boolean; thumbs?: boolean; onPick(files: PickedFile[]): void }): void;
  /** Adds a heading to the plugin editor inspector, like an <h1> to <h6>. `level` defaults to 1. `back` shows a Back button with the heading and calls it when it is tapped: for the top of a sub-inspector, to return to the main one. */
  header(text: string, options?: { level?: 1 | 2 | 3 | 4 | 5 | 6; back?(): void }): void;
  /** Starts a foldable group in the plugin editor inspector. Every control added after it, up to the next `group`, is inside it, and tapping the group's title folds or unfolds them. Controls added before the first `group` are always showing. `open` is whether it starts unfolded, and defaults to false; once the person has tapped a group, their choice is kept while the editor is open. Pass `enabled` to put a checkbox in the title, ticked when it is true, for a group that is switched on and off as a whole (like a module of a particle system): `onToggle` gets the new value when it is tapped and the editor runs the plugin again after it. The title of a group that is off is dimmed, and its controls stay so they can still be set. */
  group(label: string, options?: { open?: boolean; enabled?: boolean; onToggle?(enabled: boolean): void }): void;
  /** Runs the plugin's `inspectorGUI` and `previewCanvas` again, for a change that did not come from one of its controls (a tap on the preview, say). The inspector can then show another set of controls, such as one for what was tapped. */
  refresh(): void;
  /** Says the canvas `previewCanvas` returned was changed in place (a layer moved, turned or scaled), so the preview draws it again at once. A slider says this itself; a change that comes from a gesture says it here. */
  redraw(): void;
  /** Opens the inspector over the preview, on a screen too narrow to show it beside the preview, for when the plugin has something to show there (the settings of what was tapped). It does nothing where the inspector is always showing. */
  open(): void;
  /** Adds two number fields side by side, like a size or a point. `value` defaults to `[0, 0]` and `labels` to `['Width', 'Height']`. `min` and `max` limit both numbers. `onChange` gets both numbers each time one is changed to a number. */
  size(
    label: string,
    options?: {
      value?: [number, number];
      labels?: [string, string];
      reset?: boolean;
      min?: number;
      max?: number;
      onChange?(value: [number, number]): void;
    },
  ): void;
  /** Adds a bar of buttons to pick one of `options`, across the whole width. `value` defaults to the first. With `momentary` the bar is a row of buttons that act when tapped and never stay selected. The editor runs the plugin again after `onChange`. */
  select(label: string, options: { options: string[]; value?: string; momentary?: boolean; onChange?(value: string): void }): void;
  /** Adds a box for a line of text. `value` defaults to nothing and `placeholder` is shown while it is empty. `onChange` gets the text a moment after typing stops, and the editor runs the plugin again after it. */
  text(label: string, options?: { value?: string; placeholder?: string; onChange?(value: string): void }): void;
  /** Adds a button showing the chosen font family (`value`, or "Choose a font"). Tapping it opens the Fonts overlay, where the user browses the fonts on the device and downloads more. `onPick` gets the family, which works with `app.fonts.renderText`; the editor runs the plugin again after it. */
  fontPicker(label: string, options?: { value?: string; onPick?(family: string): void }): void;
  /** Adds a grid of thumbnails of `files` to choose from, `rows` high (default 2) with the rest reached by scrolling sideways, or every one of them when `rows` is `'all'`. `onPick` gets the place in `files` of the one tapped, and the editor runs the plugin again after it. */
  pictures(label: string, options: { files: readonly PickedFile[]; rows?: number | 'all'; onPick?(index: number): void }): void;
  /** Adds an on/off switch. `value` defaults to false. The editor runs the plugin again after `onChange`, which gets whether it is on. */
  toggle(label: string, options?: { value?: boolean; onChange?(value: boolean): void }): void;
  /**
   * Adds a color. It shows a swatch of the color and its web color, and opens the app's color picker when tapped: a square for how colorful and
   * how bright, a bar for which color, named colors for the common choices, and boxes to type a color. `value` is `[red, green, blue]` (each 0 to
   * 255, white by default), with the strength as a fourth number when `alpha` is true. `title` is the words over the picker (the control's name by
   * default) and `swatches` the named colors it shows. `onChange` gets the color, in the same form, when the person presses OK, and the editor runs the
   * plugin again after it. `onPreview` gets the color as the person drags in the picker, before OK, so a plugin can show it at once; if the picker is cancelled it
   * is called once more with the color the control had. The editor does not run the plugin again for it: change what is showing, as a slider's `onChange` does.
   */
  color(
    label: string,
    options?: {
      value?: number[];
      alpha?: boolean;
      title?: string;
      swatches?: { label: string; rgb: [number, number, number] }[];
      onChange?(value: number[]): void;
      onPreview?(value: number[]): void;
    },
  ): void;
  /**
   * Adds a gradient: a bar showing it, which opens the gradient editor when it is tapped. `value` is `{ colors, alphas }`: `colors` are `{ at, color: [red, green, blue] }` and `alphas` are `{ at, alpha }`, with `at` from 0 (the start) to 1 (the end) and `alpha` from 0 (not there) to 255 (solid). The strength has stops of its own, so it need not change where the color does, as in Unity's gradient editor. Each list needs a stop (one that has none gets a white, or a solid, one), and the default is solid white. `title` is the words over the editor (the control's name by default) and `swatches` the named colors the color picker of a stop shows. `onChange` gets the gradient, each list in order along it, when the person presses OK, and the editor runs the plugin again after it. `onPreview` gets it as it is edited, before OK, and once more with the old gradient if the editor is cancelled; the editor does not run the plugin again for it.
   */
  gradient(
    label: string,
    options?: {
      value?: { colors: { at: number; color: number[] }[]; alphas: { at: number; alpha: number }[] };
      title?: string;
      swatches?: { label: string; rgb: [number, number, number] }[];
      onChange?(value: { colors: { at: number; color: [number, number, number] }[]; alphas: { at: number; alpha: number }[] }): void;
      onPreview?(value: { colors: { at: number; color: [number, number, number] }[]; alphas: { at: number; alpha: number }[] }): void;
    },
  ): void;
  /**
   * Adds a curve: a small drawing of it across the row, which opens the curve editor when it is tapped. `value` is the points, each `[x, y]`, with `x` from 0 (the start) to 1 (the end) and `y` from `min` to `max` (0 and 1 by default, and the range of the editor). The curve is a smooth line through the points, flat before the first and after the last, and the editor draws it with the library's own curve, so it is the line the plugin makes. A curve needs a point; with none it is flat at `max`. `presets` are named shapes the editor offers to start from, each `{ label, value }`. `title` is the words over the editor (the control's name by default). `onChange` gets the points, in order along the curve, when the person presses OK, and the editor runs the plugin again after it. `onPreview` gets them as the curve is edited, before OK, and once more with the old points if the editor is cancelled; the editor does not run the plugin again for it.
   */
  curve(
    label: string,
    options?: {
      value?: [number, number][];
      min?: number;
      max?: number;
      title?: string;
      presets?: { label: string; value: [number, number][] }[];
      onChange?(value: [number, number][]): void;
      onPreview?(value: [number, number][]): void;
    },
  ): void;
  /** Adds one number field.`value` defaults to `min` (or 0), `step` to 1, and `reset` to true. `min` and `max` limit the number. The editor runs the plugin again after `onChange`. */
  number(
    label: string,
    options?: {
      value?: number;
      min?: number;
      max?: number;
      step?: number;
      reset?: boolean;
      onChange?(value: number): void;
    },
  ): void;
  /** Adds a slider to the plugin editor inspector. `min` defaults to 0, `step` to 1 and `range` to false (one thumb). */
  slider(
    label: string,
    options: {
      min?: number;
      max: number;
      step?: number;
      /** The name on a line of its own with the slider under it. Defaults to false, and to true when `range` is true. */ multiline?: boolean;
      /** A reset button beside the name, which puts the slider back to where it was when the editor opened. Defaults to true. */ reset?: boolean;
      /** Runs the plugin again once the slider stops moving, for a value that changes how the picture is made. Defaults to false. */ rebuild?: boolean;
    } & (
      | { range?: false; value?: number; onChange?(value: number): void }
      | { range: true; value?: [number, number]; onChange?(value: [number, number]): void }
    ),
  ): void;
};
/** A random number generator that makes the same numbers every time it is given the same seed. */
export declare function seededRandom(s: string | number): import('rand-seed').default;
/** A seeded random number generator instance, created by `seededRandom`. */
export type Rand = import('rand-seed').default;
/** A whole number from `min` to `max`, either of which it can be, drawn from `rand`. */
export declare function randomBetween(rand: Rand, min: number, max: number): number;
/** The numbers 0 up to `count` in an order drawn from `rand`. */
export declare function shuffled(count: number, rand: Rand): number[];
/** Reads pictures from files, `atOnce` (4 by default) at a time, off the JavaScript thread, so a long list never holds every full-size picture in memory together. When `within` gives a path a box (width, height), a picture bigger than it is shrunk in place right after it is read, to the smallest size that still covers the box with its own proportions; `shrunk` says it was. A path listed twice is read once. Calls that overlap share one limit of 4, and one whose `stop` says true reads no more and gives what it has. The caller releases the pictures. If any file fails, the others are released and the first error is thrown. */
export declare function readPictures(
  paths: string[],
  options?: { atOnce?: number; within?: (path: string) => [number, number] | undefined; stop?: () => boolean },
): Promise<Map<string, { picture: ImageLike; shrunk: boolean }>>;
/** The circle round each ring of an area (rings are `[x, y]` fractions of the photo), in pixels of a photo `width` by `height`: the middle of the ring's box and half its diagonal. */
export declare function areaSpots(rings: number[][][], width: number, height: number): { x: number; y: number; radius: number }[];

export type AiPendingNoticeText = { text: string; subText?: string; detail?: string };
/** Summary of an AI model available to the app. */

// #region The Alakazam API: AI that runs on the server (Stability AI image services, reading settings from words)

/** The picture formats the Stability services answer in. */
export type StabilityOutputFormat = 'png' | 'jpeg' | 'webp';

export type StabilityStylePreset =
  | '3d-model'
  | 'analog-film'
  | 'anime'
  | 'cinematic'
  | 'comic-book'
  | 'digital-art'
  | 'enhance'
  | 'fantasy-art'
  | 'isometric'
  | 'line-art'
  | 'low-poly'
  | 'modeling-compound'
  | 'neon-punk'
  | 'origami'
  | 'photographic'
  | 'pixel-art'
  | 'tile-texture';

/** Fields most services share. Pictures are base64 text. */
type Common = {
  /** 0 picks a random seed (0 to 4294967294). */
  seed?: number;
  /** Defaults to 'png'. */
  output_format?: StabilityOutputFormat;
};
type Prompted = Common & {
  /** What to draw (up to 10000 characters). */
  prompt: string;
  /** What to keep out of the picture. */
  negative_prompt?: string;
};

/**
 * The parameters each Stability AI Image Service takes, named as Bedrock names them.
 * See https://docs.aws.amazon.com/bedrock/latest/userguide/stable-image-services.html
 */
export type StabilityParams = {
  'creative-upscale': Prompted & { image: string; creativity?: number; style_preset?: StabilityStylePreset };
  'conservative-upscale': Prompted & { image: string; creativity?: number };
  'fast-upscale': { image: string; output_format: StabilityOutputFormat };
  /** Without `mask`, the transparent pixels of `image` are filled in. */
  inpaint: Prompted & { image: string; mask?: string; grow_mask?: number; style_preset?: StabilityStylePreset };
  /** At least one of `left`, `right`, `up`, `down` (pixels, 0 to 2000) must be set. */
  outpaint: Common & {
    image: string;
    prompt?: string;
    creativity?: number;
    left?: number;
    right?: number;
    up?: number;
    down?: number;
    style_preset?: StabilityStylePreset;
  };
  'search-and-recolor': Prompted & { image: string; select_prompt: string; grow_mask?: number; style_preset?: StabilityStylePreset };
  'search-and-replace': Prompted & { image: string; search_prompt: string; grow_mask?: number; style_preset?: StabilityStylePreset };
  erase: Common & { image: string; mask?: string; grow_mask?: number };
  'remove-background': { image: string; output_format?: StabilityOutputFormat };
  'control-sketch': Prompted & { image: string; control_strength?: number; style_preset?: StabilityStylePreset };
  'control-structure': Prompted & { image: string; control_strength?: number; style_preset?: StabilityStylePreset };
  'style-guide': Prompted & { image: string; fidelity?: number; aspect_ratio?: string; style_preset?: StabilityStylePreset };
  'style-transfer': Common & {
    init_image: string;
    style_image: string;
    prompt?: string;
    negative_prompt?: string;
    composition_fidelity?: number;
    style_strength?: number;
    change_strength?: number;
  };
};
export type StabilityService = keyof StabilityParams;

export type StabilityResult = {
  /** Base64 image data in `outputFormat`. */
  image: string;
  seed: number;
  outputFormat: StabilityOutputFormat;
};

/** One visible object found in an image. Coordinates are normalized from 0 to 1, from the top-left of the image. */
export type FindLocation = { center: [number, number]; path: [number, number][] };
/** All visible objects matching a description, with the best matches first. */
export type FindResult = FindLocation[];

/** The image geometry an assistant-driven tool needs. */
export type AssistantTargetKind = 'mask' | 'points' | 'rect';
/** How a control asks the assistant to locate what it operates on. */
export type AssistantTargetSpec = {
  kind: AssistantTargetKind;
  /** An existing read setting that names the target. When omitted, the assistant asks for a setting named `target`. */
  setting?: string;
  /** Tells the text reader what visible things to extract from the request. */
  description: string;
};
/** The located geometry, translated from normalized find coordinates into pixels of the current image. */
export type AssistantTarget =
  | { kind: 'mask'; paths: [number, number][][] }
  | { kind: 'points'; points: { x: number; y: number; radius: number }[] }
  | { kind: 'rect'; rect: { x: number; y: number; width: number; height: number } };

/** One setting a control can take from words, as `app.cloud.understand` reads it. */
export type TextSetting =
  | { name: string; type: 'number'; description: string; min: number; max: number }
  | { name: string; type: 'color' | 'colors' | 'point' | 'text' | 'texts'; description: string }
  | { name: string; type: 'choice'; description: string; options: string[] };

/**
 * What was read from the words: each setting the person mentioned, by name, in the form it asks for. A `number` is inside its range, a
 * `color` is `"#rrggbb"`, `colors` is a list of those, a `point` is `[x, y]` from 0 to 1 with `[0, 0]` the top left, a `choice` is one of its
 * options. A setting the person did not mention is not there.
 */
export type ReadSettings = Record<string, number | string | string[] | [number, number]>;

/**
 * An edit made from words: a slider set to a value; some places of a slider that holds several values (`set`, by place), the others kept as
 * they are; actions applied in order; or a tool run with the answers its `ask` dialog would have collected, by field name.
 */
export type TextEdit =
  | { slider: string; value: number | number[] }
  | { slider: string; set: Record<number, number> }
  | { actions: string[] }
  | { tool: string; answers: Record<string, string | number> };

/**
 * How a control takes its settings from what a person typed ("red lipstick" sets the Lipstick color): the `settings` the server reads out of
 * the words, and the `edit` that what was read becomes, or `undefined` when it says nothing the control can use. `current` is what a slider
 * holds now. The phrases a person might type to find the control are in the plugin's `plugin.yml` as `assistant_phrases`.
 */
export type FromText = {
  settings: TextSetting[];
  edit: (read: ReadSettings, current: (sliderKey: string) => number | number[] | undefined) => TextEdit | undefined;
};

/**
 * A `FromText` for one amount of a slider: "a lot more tan", "smooth my skin a little". The amount is read in percent and put on the
 * slider's range; a `signed` slider goes both ways from nothing, its percent from -100 to 100. `at` is the place in a slider that holds
 * several values; `whole` rounds to a whole number. `name` is the setting's name, `amount` unless the control reads several amounts
 * (`combinedFromText`).
 */
export declare function amountFromText(options: {
  slider: string;
  description: string;
  min: number;
  max: number;
  signed?: boolean;
  at?: number;
  whole?: boolean;
  name?: string;
}): FromText;

/**
 * A `FromText` for the color of a slider set with swatches: "red lipstick". `values` is the same one the control gives `swatchesOf`, so the
 * color read is laid on the sliders as a swatch of that color would be.
 */
export declare function colorFromText(options: {
  slider: string;
  description: string;
  values: (hue: number, saturation: number, brightness: number, label: string) => (number | undefined)[];
}): FromText;

/**
 * Several settings of one slider from words at once: "a soft, light pink blush, not too strong" sets the color, softness and strength
 * together. Each part reads its own settings (their names must differ) and sets its own places of the slider; what they read becomes one
 * edit. Where two parts set the same place the later one wins, so list a color before the amounts that refine it.
 */
export declare function combinedFromText(...parts: FromText[]): FromText;

/**
 * A control a person can find by typing (`app.controls.findable`): its key, the name they see, where it is (the section and groups on the
 * way to it, such as "Beauty > Makeup"), how they might ask for it, and the settings it takes from words, if any.
 */
export type FindableControl = {
  key: string;
  label: string;
  place: string;
  assistantPhrases: string[];
  settings?: TextSetting[];
  cloud?: boolean;
  assistantTarget?: AssistantTargetSpec;
};

/** What an assistant answers for a request: the controls that match best (best first, at most a few), and the one it changed, if any. */
export type AssistantAnswer = {
  matches: { key: string; label: string; score: number }[];
  applied: string | null;
  /** No tool does what was asked (making someone older, answering a question): nothing was changed, and `matches` are only suggestions. */
  unsupported?: boolean;
};

/**
 * What a script with the `assistant` capability exports as its default: it takes what a person typed ("make the image brighter by 20%"),
 * finds the control they mean, sets it when it can read how, and answers with what it did. The app's request box calls it.
 */
export type AssistantScript = (text: string) => Promise<AssistantAnswer>;

// #endregion

export type AppModel = {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
  kinds: string[];
  downloaded: boolean;
};
/** Generic app services available to plugin controls. */
export declare const app: {
  /** What a plugin keeps with its project, for state no control holds (which picture a cell was swapped for, say). Plain data only; saved with the project a moment after it changes and given back, before the plugin runs, when the project opens. */
  saved: {
    /** What was kept under `name`, or `undefined` when nothing was. */
    get(name: string): unknown;
    /** Keeps `value` under `name`. */
    set(name: string, value: unknown): void;
  };
  /** The files the plugin ships (its `assets` in plugin.yml, such as sprites). */
  assets: {
    /** The path on the device of an asset, given its path relative to the plugin's folder (`'sprites/spark.png'`). Throws if the plugin shipped no such file. */
    path(relative: string): string;
    /** The files at `where`, one place or several, each a folder the plugin shipped (with the folders in it) or a file, named and laid out however the plugin likes. They are paths relative to the plugin's folder in name order, each of which `path` accepts. Adding a file to a folder adds it here, so a plugin lets a person choose among its assets without naming them. A folder that is not there has none. */
    list(where: string | string[]): string[];
  };
  /**
   * What the plugin keeps for itself across projects, as named text (write JSON): a particle maker's systems, so any project can use them
   * later. Each plugin has its own saves and cannot reach another's. They are kept beside the plugin and not in it, so removing the plugin
   * does not remove them. A name is letters, digits, spaces, `-`, `_` and `.` (at most 100, not starting with a dot) and a save is at most
   * 5 MB. These throw when a name is not allowed, a save is too big, or the device cannot write it.
   */
  saves: {
    /** The names of the plugin's saves, in order. */
    list(): string[];
    /** The text of a save, or `undefined` when there is none with that name. */
    read(name: string): string | undefined;
    /** Keeps `text` under `name`, replacing what was there. */
    write(name: string, text: string): void;
    /** Copies the file at `source` (the `uri` of a picked file) into the saves as `name`, for a save that is not text, such as a sprite. At most 16 MB. */
    importFile(name: string, source: string): void;
    /** Where the save is on the device, to read it as a file (`Image.read`), or `undefined` when there is none with that name. */
    pathOf(name: string): string | undefined;
    /** Removes a save. It does nothing when there is none with that name. */
    remove(name: string): void;
  };
  /** Which gestures on the preview the plugin takes. */
  gestures: {
    /**
     * Says which two-finger gestures (`events.pinches`) the plugin takes; the rest zoom, turn and move the preview. `claim` is asked once, as
     * the second finger lands, with the middle between the fingers (`x`, `y`, `imageX`, `imageY` as in `events.taps`) and `imageScale`, how
     * many photo pixels are one preview pixel there. Return true to take the pinch. Without a claim, a plugin that listens takes every pinch.
     * Returns what cancels the claim, which is also cancelled when the plugin closes.
     */
    claimPinch(claim: (point: { x: number; y: number; imageX: number | null; imageY: number | null; imageScale: number }) => boolean): { unsubscribe(): void };
  };
  /** The app's color picker, which `inspector.color` opens too. */
  colors: {
    /** Opens the color picker. Answers with the color when the person presses OK, as `[red, green, blue]` (each 0 to 255) and the strength as a fourth number when `alpha` is true, or `null` when they cancel. `value` is where it starts (white by default) and `swatches` the named colors it shows. */
    pick(options?: {
      title?: string;
      value?: number[];
      alpha?: boolean;
      swatches?: { label: string; rgb: [number, number, number] }[];
      /** Called with the color as the person drags, before OK, and once more with the starting color if they cancel. */
      onPreview?(value: number[]): void;
    }): Promise<number[] | null>;
  };
  /** Gizmos: shapes the app draws over the preview. They follow the picture as it is zoomed, moved and turned, and go away when the workspace closes. Positions are in pixels of the canvas `previewCanvas` returned. */
  gizmos: {
    /** Sets the color of the gizmos drawn from now on, until it is set again. Gizmos already drawn keep theirs. `null` goes back to the default, white. */
    color(color: ColorLike | null): void;
    /** Sets how wide the lines of the gizmos drawn from now on are, in screen pixels. The default is 3. */
    size(pixels: number): void;
    /** Draws a frame round four corners (each `[x, y]`: top left, top right, bottom right, bottom left) as the gizmo `name`, in the color and width set. A soft dark line is drawn under it so it shows on any picture. Setting a name again moves it. `canvas.quadInParent()` gives the corners of a canvas inside another, and `canvas.childAt(x, y)` finds the canvas on top at a point. */
    setBox(name: string, corners: number[][]): void;
    /**
     * Draws a dot as the gizmo `name` at `point`, as shares of the canvas `previewCanvas` returned: `[0, 0]` is its top left and `[1, 1]` its bottom
     * right. The dot has a dark halo, a white ring and the gizmo color in the middle, stays the same size on the screen at any zoom, and
     * follows the picture. Setting a name again moves it. It is for any point the person chooses: the source of an effect, the end of a gradient.
     * `previewCanvas` runs before the app shows the canvas it returns, so a dot placed from it names that canvas: `setPoint(name, point, canvas)`.
     * Without one, the canvas on show is used.
     */
    setPoint(name: string, point: [number, number], canvas?: CanvasLike): void;
    /**
     * Lets the person tap the preview to choose a point. Each tap on the canvas calls `onPick` with the point as shares of the canvas's width and
     * height (`[0, 0]` the top left, `[1, 1]` the bottom right) and puts the dot gizmo `name` there; a tap off the canvas does nothing. Run
     * `inspector.refresh()` in `onPick` when the choice changes what the plugin makes. Returns what stops it, which is also stopped when the
     * plugin closes.
     */
    pickPoint(name: string, onPick: (point: [number, number]) => void): { unsubscribe(): void };
    /** Takes the gizmo `name` away. */
    remove(name: string): void;
  };
  /** Fonts downloaded on the Fonts screen, and text set in them. */
  fonts: {
    /** The names of the families on this device. */
    installed(): string[];
    /** Writes `text` in a family of `installed` as a new transparent image sized around the letters, which the caller releases. `size` is the size of the letters in pixels, `width` wraps the text to that many pixels and `align` lines it up (left by default). Null when there is nothing to write: no text, or a family that is not on this device. */
    renderText(spec: { text: string; family: string; size: number; color?: import('@abra/core/color').ColorLike; width?: number; align?: 'left' | 'center' | 'right' }): ImageLike | null;
    /** Writes `spec.text` (as `renderText`) on `layer`, centered across `box` and lined up inside it as `vertical` says (middle by default). The layer is hidden when there is nothing to write. */
    placeText(
      layer: import('@abra/core/canvas').LayerLike,
      box: Rect,
      spec: { text: string; family: string; size: number; color?: import('@abra/core/color').ColorLike; width?: number; align?: 'left' | 'center' | 'right' },
      vertical?: 'top' | 'middle' | 'bottom',
    ): void;
  };
  /** Access the current editor image, selection areas, and editor state. */
  editor: {
    /** Current editor image, or null when no image is open. */
    currentImage(): ImageLike | null;
    /** Whether an undo or redo operation is available. */
    hasHistory(): boolean;
    /** Flush pending editor updates. */
    flush(): void;
    /** Read saved polygon rings for an area key. */
    area(key: string): number[][][];
    /** Save polygon rings for an area key. */
    setArea(key: string, rings: number[][][]): void;
    /** Show or clear the editor's busy state. */
    setBusy(value: boolean): void;
    /** Replace the current image with the result while retaining the original for history. */
    replaceImage(image: ImageLike, result: ImageLike): void;
    /** Detected subjects with their bounds and masks when analysis is available. */
    subjects(): { id: number; x: number; y: number; width: number; height: number; mask: MaskLike }[];
    /** Gives `change` a copy of the current image to edit and, when it returns true, makes the copy the editor's image. The copy is released either way. False when no project is open or nothing changed. */
    edit(change: (photo: ImageLike) => boolean): boolean;
    edit(change: (photo: ImageLike) => Promise<boolean>): Promise<boolean>;
  };
  /**
   * Read-only streams of what changes in the editor. Call `subscribe` on one to listen; the app cancels every subscription when the plugin
   * closes, so a plugin never has to unsubscribe. The returned subscription can still be cancelled earlier with `unsubscribe()`. A stream that
   * holds a current value (areas, history, adjustments, people, aiProgress, historyReady) calls the listener once right away with it.
   */
  events: {
    /** Every area the user has drawn, as polygon points per area key. */
    areas: PluginStream<{ key: string; points: [number, number][] }[]>;
    /** The edit history: every step, and how many are applied. */
    history: PluginStream<{ entries: readonly unknown[]; cursor: number }>;
    /** Whether the edit history is ready. It is false until the editor session has opened. */
    historyReady: PluginStream<boolean>;
    /** The value of every adjustment control, by control key. */
    adjustments: PluginStream<Record<string, unknown>>;
    /** People found in the image, or null before analysis has run. */
    people: PluginStream<{ id: number; x: number; y: number; width: number; height: number }[] | null>;
    /** Progress of each running AI task from 0 to 1, or null while its length is unknown. */
    aiProgress: PluginStream<Record<string, number | null>>;
    /**
     * A tap on the preview. `x` and `y` are in the preview's pixels from its top-left; `imageX` and `imageY` are the same spot in the photo's
     * pixels, or null when the tap was off the photo. Does not fire while a plugin listens to `touches`.
     */
    taps: PluginStream<{ x: number; y: number; imageX: number | null; imageY: number | null }>;
    /**
     * One finger on the preview, from `down` through `move` to `up` (or `cancel` if a second finger or the app took it). Coordinates are as in
     * `taps`. While a plugin listens, a single finger belongs to the plugin and does not pan the photo; two fingers still pinch and pan. The
     * touch layer is removed again when the plugin closes.
     */
    touches: PluginStream<{ type: 'down' | 'move' | 'up' | 'cancel'; x: number; y: number; imageX: number | null; imageY: number | null }>;
    /**
     * Two fingers on the preview, from `start` through `change` to `end`. `x` and `y` are the middle between the fingers, as in `taps` (with
     * `imageX` and `imageY` the same spot in the photo's pixels, or null off the photo). `scale` is how far apart the fingers are compared with
     * at `start` (1 at `start`), `rotation` is how far the line between them has turned since `start`, in degrees, and `dx` and `dy` is how far
     * their middle has moved in the preview's pixels (`imageDx` and `imageDy` in the photo's, or null off the photo). While a plugin listens,
     * two fingers belong to the plugin and do not zoom, turn or move the preview, unless `gestures.claimPinch` says otherwise; one finger still
     * pans it. Removed again when the plugin closes.
     */
    pinches: PluginStream<{
      type: 'start' | 'change' | 'end';
      x: number;
      y: number;
      imageX: number | null;
      imageY: number | null;
      scale: number;
      rotation: number;
      dx: number;
      dy: number;
      imageDx: number | null;
      imageDy: number | null;
    }>;
  };
  /** Select, prepare, run, and release AI models. */
  ai: {
    /** List models known to the app. */
    models(): readonly AppModel[];
    /** Return the selected model ID for a plugin-defined key, or null. */
    selectedModel(key: string): string | null;
    /** Select a model for a plugin-defined key and role. */
    setSelectedModel(key: string, role: string): void;
    /** Return model roles that are not currently available. */
    missing(roles: readonly string[]): string[];
    /** Ask the app to request missing model roles and invoke `onReady` when ready. */
    requestModels(title: string, roles: readonly string[], onReady: () => void): void;
    /** The enabled model of `kind` the user chose for `key`, else the first one. Null when there is none (a message is shown under `key`) or it is not on the device yet (it is asked for, and `retry` runs once it arrives). `title` names the feature in both. */
    ensureModel(key: string, kind: string, title: string, retry: () => void): AppModel | null;
    /** Runs `work` as one AI job: the editor is busy, `notice` is shown and `progress` is reported until it ends. A failure is shown as a message under `key`, led by `failure`. Resolves to whether `work` finished. */
    job(options: { key: string; progress: string; notice: AiPendingNoticeText; failure: string }, work: () => Promise<void>): Promise<boolean>;
    /** Prepare a model for use by the named owner and role. */
    prepareModel(owner: string, role: string): Promise<void>;
    /** Release models prepared by an owner, optionally limited to one role. */
    releaseModel(owner: string, role?: string): void;
    /** Run asynchronous work with a prepared model. */
    withModel<T>(owner: string, role: string, work: (model: AiModel) => Promise<T>): Promise<T>;
    /** Run a model file with a caller-supplied manifest and release the model afterward. */
    withManifest<T>(role: string, manifest: string, work: (model: AiModel) => Promise<T>): Promise<T>;
    /** Runs a class-based segmentation model (`semantic-mask` decoder) over `photo` and gives the mask of `maskClasses`, or undefined when nothing was found. `classes` names every class the model outputs, in order. The caller releases the mask. */
    segment(role: string, photo: ImageLike, spec: { name: string; inputSize: number; classes: string[]; maskClasses: number[] }): Promise<MaskLike | undefined>;
    /** Run an image model and get its result (for example, a segmentation mask). */
    run(model: AiModel, image: ImageLike): Promise<{ mask(): MaskLike }>;
    runGuided(model: AiModel, image: ImageLike, mask: MaskLike): Promise<{ image(): ImageLike }>;
    /** Run asynchronous work while reporting progress under a plugin-owned key. */
    withProgress<T>(key: string, work: () => Promise<T>): Promise<T>;
  };
  /** Add completed edits to history and save editor changes. */
  history: {
    /**
     * Commit a retouch to editor history after `editor.replaceImage`. A plugin tool commits `{ type: 'plugin-retouch', key, area, spots }`:
     * its control key, what was circled (an `area` tool) and the parts of the photo it replaced (`areaSpots` of the circle, or `[]`).
     */
    commitRetouch(change: { type: string; [key: string]: unknown }): void;
    /** Persist pending editor changes. */
    save(): Promise<void>;
  };
  /** Show temporary messages associated with plugin tools. */
  tools: { setMessage(key: string, message: string | null): void };
  /** Small dialogs the app shows for a plugin and answers with what the person chose; `null` when they cancel. */
  dialogs: {
    /** Asks for a line of text (`title` is the question) and answers with what was typed, trimmed and never empty. */
    text(options: { title: string; placeholder?: string; button?: string; value?: string }): Promise<string | null>;
    /** Offers a few `choices` and answers with the place of the one tapped. */
    choose(options: { title: string; message?: string; choices: string[] }): Promise<number | null>;
  };
  /** Every control of the editor, the app's own and every plugin's, to find one from what a person typed and set it. */
  controls: {
    /** The controls a person can find by typing, the ones that list assistant phrases. */
    findable(): FindableControl[];
    /**
     * Makes the edit `read` describes on the control `key` (the control says how, with its `fromText`) and shows the control, as if the person
     * had set it: one step to undo. A tool runs with the answers read for its dialog, and this waits until it is done. False when there is
     * no such control, it takes nothing from words, or `read` says nothing it can use.
     */
    apply(key: string, read: ReadSettings, locations?: FindResult): Promise<boolean>;
    /** Shows the control `key` in the editor without changing it. False when there is no such control. */
    open(key: string): boolean;
  };
  /**
   * AI that runs on the server, through the Alakazam API (which holds the cloud access, so no key ships in the app or a plugin). Each call is
   * a network request: it needs a connection, can take seconds, and fails with a message for a person when the server cannot be reached or
   * gives nothing back. Pictures go as base64 text (`writeBase64Async`) and come back the same way (`Image.readBase64Async`).
   */
  cloud: {
    /**
     * Finds all visible objects that match `text`. The app sends a proportionally scaled copy of `image`; it never changes the caller's
     * image. Each `center` is `[x, y]`; each `path` is an outline of `[x, y]` points, using the four corners for a box. Coordinates are
     * normalized from 0 to 1: multiply by `image.width()` and `image.height()` to get image pixels. Returns `[]` for no matches.
     */
    find(text: string, image: ImageLike, signal?: AbortSignal): Promise<FindResult>;
    /**
     * Runs one Stability AI image service (Inpaint, Erase, Search and Replace, Remove Background, Style Transfer, ...) with the parameters
     * that service takes, and gives the picture it made. Each costs money per picture. Fails when the service makes no picture (its content
     * filter blocked it, say).
     */
    stability<S extends StabilityService>(service: S, params: StabilityParams[S], signal?: AbortSignal): Promise<StabilityResult>;
    /**
     * Reads the settings of one control out of what a person typed, with a small text model: "make the image brighter by 20%" read for a
     * Brightness control with an `amount` setting gives `{ amount: 20 }`. Only the settings the person mentioned come back, each checked to
     * be the form it asks for. Cheap (a small fraction of a cent).
     *
     * - `text`: What the person typed.
     * - `control`: The name of the control as a person sees it, and the settings it takes.
     * - `options.careful`: Read with a larger model, for a choice that needs judgement more than reading (which tool does this, or none).
     *   Still a fraction of a cent.
     */
    understand(
      text: string,
      control: { label: string; settings: readonly TextSetting[] },
      options?: { careful?: boolean; signal?: AbortSignal },
    ): Promise<ReadSettings>;
  };
};
/** Detect facial regions in an image when analysis is available. */
export declare function faceMasks(photo: ImageLike): Promise<Record<string, MaskLike> | undefined>;
/** Rasterize polygon rings into a mask of the given dimensions. `keep` can retain the mask for later use. */
export declare function areaMask(rings: number[][][], width: number, height: number, keep: Keep): MaskLike;
/** Test whether a face or region identified by `box` belongs to the supplied person bounds. */
export declare function belongsTo(
  box: string,
  photo: { width(): number; height(): number },
  person: { x: number; y: number; width: number; height: number } | undefined,
  others?: number[],
): boolean;
/** Find faces with their parsed regions, crop positions and landmark results for general facial effects. */
export declare function findFaces(
  photo: ImageLike,
  keep: Keep,
): AsyncGenerator<{
  body: Rect;
  labels: { maskNamed(names: string[]): MaskLike };
  zoom: Rect;
  face: Rect;
  faceImage: ImageLike;
  landmarks: { landmarks: { point: { x: number; y: number } }[] };
}>;
export declare function derivedFor(
  owner: Preloaded,
  group: string,
  variant: string,
  make: () => DataLike | undefined,
): DataLike | undefined;
/** Retain values for the lifetime of the current tool execution. */
export type Keep = {
  <V>(value: V): V;
  <V extends unknown[]>(...values: V): V;
};
/** Run work with a `keep` function for retaining returned values. */
export declare function owning<T>(work: (keep: Keep) => T): T;
/** Release retained images, masks, or other toolkit values after use. */
export declare function release(...values: unknown[]): void;
/** Paint masked regions onto a painting sheet with the given color. */
export declare function paintSheet(sheet: Painting, regions: MaskLike[], color: Color): void;
/** Attach per-color values generated by `values` to each named swatch. */
export declare function swatchesOf(
  colors: { label: string; color: string }[],
  values: (hue: number, saturation: number, brightness: number, label: string) => (number | undefined)[],
): { label: string; color: string; values: (number | undefined)[] }[];

/** Context passed to plugin callbacks while a tool runs. */
export type ToolContext = {
  /** Current editor-to-image scale factor. */
  scale: number;
  /** Data prepared by the control's preload function. */
  preloaded?: Preloaded;
  /** Saved polygon areas corresponding to the control's `areaKeys`. */
  areas?: (number[][][] | undefined)[];
  /** Bounds of the currently selected person, when present. */
  person?: { x: number; y: number; width: number; height: number; id?: number };
  /** Lazily obtain the current skin mask, when available. */
  skin?: () => MaskLike | undefined;
  /** IDs of other detected subjects. */
  others?: number[];
  /** Current numeric control values. */
  values?: number[];
};
/** Image or mask data a plugin can preload or cache. */
export type DataLike = ImageLike | MaskLike;
/** Values returned from a control's preload hook. */
export type Preloaded = DataLike[] | Record<string, DataLike>;
/** Synchronous or asynchronous result accepted from a preload hook. */
export type Preloading =
  | void
  | DataLike
  | DataLike[]
  | Record<string, DataLike>
  | Promise<void | DataLike | DataLike[] | Record<string, DataLike>>;
export type PerSlider<T> = T | (T | undefined)[];
/** A single numeric setting or a low/high pair for a range control. */
export type RangeSetting = number | [number, number];
export type AdjustmentValue = number | number[];
export type PillFormat = 'signed' | 'percent' | 'plain';
/** Drawing surface passed to layer paint callbacks. */
export type Painting = {
  photo: ImageLike;
  width(): number;
  height(): number;
  painted?: { image: ImageLike; x: number; y: number };
};

/** Configuration for a slider control, including its tool, preload, and optional painted layer. */
export type SliderControl<T = unknown> = {
  kind: 'slider';
  /** How the control is set from what a person typed (`amountFromText`, `colorFromText`, or its own). */
  fromText?: FromText;
  display?: 'all' | 'tabulated';
  pillFormat?: PerSlider<PillFormat>;
  valueText?: PerSlider<(value: number) => string | undefined>;
  key: string;
  label: string;
  person?: boolean;
  face?: boolean;
  needsModels?: { title: string; roles: readonly string[] };
  /** Stable name for project-persisted analysis masks produced by this preload. */
  analysisGroup?: string;
  sliderLabel?: PerSlider<string>;
  min?: PerSlider<RangeSetting>;
  max?: PerSlider<RangeSetting>;
  step?: PerSlider<RangeSetting>;
  defaultValue?: PerSlider<RangeSetting>;
  areaKeys?: string[];
  applyOnSelect?: boolean;
  picker?: PerSlider<'skin-tan' | 'hue' | 'shade' | 'glow' | 'infrared' | 'neon' | 'swatches'>;
  swatches?: { label: string; color: string; values: (number | undefined)[] }[];
  preload?: (photo: ImageLike) => Preloading | Promise<Preloading>;
  tool?(photo: ImageLike, value: T[], context: ToolContext): ImageLike | void;
  joint?: {
    key: string;
    sliders: SliderControl[];
    tool(photo: ImageLike, values: number[][], context: ToolContext): ImageLike | void;
  };
  deferred?: boolean;
  layer?: {
    group?: 'skin' | 'makeup';
    overEarlier?: boolean;
    paint: (sheet: Painting, values: number[], context: ToolContext) => void;
    blend: BlendMode | ((values: number[]) => BlendMode);
    opacity: (values: number[]) => number;
  };
  thumb?(photo: ImageLike, context: ToolContext): ImageLike | void;
};
export type ActionControl = {
  kind: 'action';
  /** How the control is set from what a person typed. An action without one is applied as it is when asked for. */
  fromText?: FromText;
  key: string;
  label: string;
  group?: string;
  repeatable?: boolean;
  tool?(photo: ImageLike, context: ToolContext): ImageLike | void;
  deferred?: boolean;
  thumb?(photo: ImageLike, context: ToolContext): ImageLike | void;
};
/** One thing a tool's dialog asks for. The answer is under `name` in what `onApply` gets. */
export type AskField =
  /** Text, such as a description of what to make. */
  | { kind: 'text'; name: string; label?: string; placeholder: string; optional?: boolean }
  /** A whole number from `min` to `max`, starting at `value`. */
  | { kind: 'number'; name: string; label: string; min: number; max: number; value: number }
  /** One of `options`, starting at `value` (the first when there is none). */
  | { kind: 'choice'; name: string; label: string; options: string[]; value?: string }
  /** A picture from the device or a saved project. The answer is its file's path on the device. */
  | { kind: 'picture'; name: string; label: string };

/**
 * A dialog that opens when the panel's button is tapped and asks for `fields`. Its own button, which says `button`, calls `onApply` with
 * the answers by name, once every field that is not optional has one.
 */
export type Ask = { button: string; fields: AskField[] };

/**
 * The `area` panel: the person circles part of the photo and taps the tool's button, which calls `onApply` (with the answers to `ask`,
 * when the tool asks for something). The circled area is `app.editor.area(key)`. It is cleared when the tool closes.
 */
export type AreaPanel = {
  /** The words under the tool before anything is circled, and once something is. */
  hint: { empty: string; circled: string };
  /** The words on the photo while circling: for a new area, for adding to it, and for taking part back out. */
  drawHint: { new: string; add: string; subtract: string };
  /** The words on the panel's button. */
  button: string;
  /** What to ask for before the tool runs. */
  ask?: Ask;
};

/** The `photo` panel: for a tool that works on the whole photo. Its button calls `onApply` (with the answers to `ask`, when it asks). */
export type PhotoPanel = {
  /** The words under the tool. */
  hint: string;
  /** The words on the panel's button. */
  button: string;
  /** What to ask for before the tool runs. */
  ask?: Ask;
};

export type ToolControl<T = unknown> = {
  kind: 'tool';
  key: string;
  label: string;
  /** The image geometry the assistant locates before running this tool. */
  assistantTarget?: AssistantTargetSpec;
  /** Selects an app-provided panel for this tool, when needed. */
  panel?: string;
  /** What the `area` panel shows for this tool. */
  area?: AreaPanel;
  /** What the `photo` panel shows for this tool (see `PhotoPanel`). */
  photo?: PhotoPanel;
  /**
   * The panel's action. The `area` and `photo` panels pass the answers to their `ask`, by name (an empty object when they ask nothing).
   * Return the work's promise (`return edit(...)`), not `void`: the assistant runs steps one after another and waits for it, so a second
   * step does not start from the photo before the first was done. When `assistantTarget` is set, the assistant adds `assistantTarget` to
   * this value in the declared kind and in pixels of the current image.
   */
  onApply?: (value?: unknown) => unknown;
  /** True for a tool that sends the photo to a cloud service that costs money (Stability AI). The assistant prefers a tool on the device. */
  cloud?: boolean;
  /**
   * How the tool is set from what a person typed. A `photo` tool whose `ask` has fields gets one on its own (each field read from the words,
   * then `{ tool, answers }`), so most tools need none.
   */
  fromText?: FromText;
  tool?(photo: ImageLike, value: T[], context: ToolContext): ImageLike | void;
  thumb?(photo: ImageLike, context: ToolContext): ImageLike | void;
};
/** A labeled container that groups child controls. */
export type GroupControl = { kind: 'group'; key: string; label: string; controls: EditControl[] };
/** A control that combines multiple child controls into a shared tool operation. */
export type MixedControl = {
  kind: 'mixed';
  /** How the control is set from what a person typed. */
  fromText?: FromText;
  key: string;
  label: string;
  controls: EditControl[];
  thumb?(photo: ImageLike, context: ToolContext): ImageLike | void;
  tool?(photo: ImageLike, values: number[][], context: ToolContext): ImageLike | void;
};
/** Image displayed for a picker option, either a bundled asset or a rendered preview. */
export type PickerPicture = { kind: 'asset'; source: unknown } | { kind: 'rendered' };
/** One selectable item in a picker control. */
export type PickerItem = {
  key: string;
  label: string;
  picture: PickerPicture;
  onTap?: () => void;
  value?: number;
  thumb?(photo: ImageLike, context: ToolContext): ImageLike | void;
};
/** Configuration for a one-choice or multi-choice picker control. */
export type PickerControl = {
  kind: 'picker';
  key: string;
  label: string;
  selection: 'one' | 'many';
  items: PickerItem[];
  commitTo?: { slider: string; index: number };
  after?: number;
};
/** Any supported plugin editor control. */
export type EditControl = SliderControl | ActionControl | ToolControl | GroupControl | MixedControl | PickerControl;
/** Entry point for a JavaScript plugin control script. */
export type ControlScript = () => EditControl;
