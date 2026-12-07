// The app's own controls turn what was read from a person's words into the edit they mean: "20% brighter" sets Brightness to 20, "half as
// blurry" puts a blur that goes to 40 at 20, "180 degrees" turns the photo twice. It checks each control's `fromText` with what the reading
// service would give back, without the service: the model is the cloud's to test, the arithmetic is the app's.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { editSections } = require('./load-ts.cjs');

globalThis.__DEV__ = false;

/** Every control of the app's sections, by key, the controls inside groups too. */
const controls = new Map();
const visit = list => {
  for (const control of list) {
    controls.set(control.key, control);
    if (control.controls) visit(control.controls);
  }
};
for (const section of editSections()) visit(section.controls);

/** What the control `key` makes of `read`, with nothing set on any slider yet. */
const edit = (key, read) => {
  const control = controls.get(key);
  assert.ok(control?.fromText, `${key} takes its settings from words`);
  return control.fromText.edit(read, () => undefined);
};

test('an amount in percent goes on the slider in its own range', () => {
  assert.deepEqual(edit('action-brightness', { amount: 20 }), { slider: 'action-brightness', value: 20 });
  assert.deepEqual(edit('action-contrast', { amount: -50 }), { slider: 'action-contrast', value: -50 });
  // Half of a blur that goes to 40, and whole numbers only.
  assert.deepEqual(edit('action-gaussian-blur', { amount: 50 }), { slider: 'action-gaussian-blur', value: 20 });
  assert.deepEqual(edit('action-median', { amount: 30 }), { slider: 'action-median', value: 2 });
  // A strength from 0 to 1.
  assert.deepEqual(edit('action-thermal', { amount: 25 }), { slider: 'action-thermal', value: 0.25 });
  // "Set it to 0.2" is a fraction of the whole, as 20 percent is; a whole 1 is still 1 percent.
  assert.deepEqual(edit('action-thermal', { amount: 0.2 }), { slider: 'action-thermal', value: 0.2 });
  assert.deepEqual(edit('action-contrast', { amount: -0.5 }), { slider: 'action-contrast', value: -50 });
  assert.deepEqual(edit('action-thermal', { amount: 1 }), { slider: 'action-thermal', value: 0.01 });
});

test('a slider of several values changes only the place that was read', () => {
  // Light: half of 5, in its first place (Overall).
  assert.deepEqual(edit('action-exposure', { amount: 50 }), { slider: 'action-exposure', set: { 0: 2.5 } });
  assert.deepEqual(edit('action-exposure', { amount: -100 }), { slider: 'action-exposure', set: { 0: -5 } });
  assert.deepEqual(edit('action-faded-film', { amount: 40 }), { slider: 'action-faded-film', set: { 0: 0.4 } });
  // Bright & Dark Areas: what was said about each, and only that.
  assert.deepEqual(edit('action-highlights-shadows', { dark: 30 }), {
    slider: 'action-highlights-shadows',
    set: { 1: 30 },
  });
  assert.deepEqual(edit('action-highlights-shadows', { bright: -20, dark: 40 }), {
    slider: 'action-highlights-shadows',
    set: { 0: -20, 1: 40 },
  });
});

test('a count and a turn are read as what they are', () => {
  assert.deepEqual(edit('action-posterize', { colors: 3.4 }), { slider: 'action-posterize', value: 3 });
  assert.deepEqual(edit('action-rotate-right', { degrees: 180 }), {
    actions: ['action-rotate-right', 'action-rotate-right'],
  });
  assert.deepEqual(edit('action-rotate-left', { degrees: -90 }), { actions: ['action-rotate-left'] });
  assert.deepEqual(
    edit('action-rotate-right', { degrees: 270 }),
    { actions: ['action-rotate-left'] },
    'three turns one way are one the other way',
  );
  assert.equal(edit('action-rotate-right', { degrees: 360 }), undefined, 'a whole turn changes nothing');
  assert.deepEqual(edit('action-scale', { amount: 100 }), { slider: 'action-scale', value: 200 }, 'double the size');
  assert.deepEqual(edit('action-scale', { amount: -50 }), { slider: 'action-scale', value: 50 }, 'half the size');
  assert.deepEqual(
    edit('action-scale', { amount: -100 }),
    { slider: 'action-scale', value: 25 },
    'keeps the smallest usable image size',
  );
  assert.deepEqual(
    edit('action-scale', { amount: 400 }),
    { slider: 'action-scale', value: 200 },
    'limits memory growth when scaling up',
  );
});

test('words that name no setting make no edit', () => {
  for (const [key, control] of controls) {
    if (control.fromText)
      assert.equal(
        control.fromText.edit({}, () => undefined),
        undefined,
        key,
      );
  }
});

test('a gradient whose two ends were put in the same place keeps its handles', () => {
  // A small model asked for places the person never named puts both ends in the middle: that alone is no edit.
  assert.equal(edit('overlay-gradient', { start: [0.5, 0.5], end: [0.5, 0.5] }), undefined);
});

test("a photo tool with a dialog takes its settings from the dialog's fields, and runs only when it was told everything it needs", () => {
  const { askFromText } = require('./load-ts.cjs').loadTs('lib/ai/find-control.ts', {});
  const recolor = {
    kind: 'tool',
    key: 'alakazam.ai-tools.recolor',
    label: 'Recolor',
    panel: 'photo',
    photo: {
      ask: {
        button: 'Recolor',
        fields: [
          { kind: 'text', name: 'select', label: 'Find', placeholder: 'What to change, like "the car"' },
          { kind: 'text', name: 'prompt', label: 'New color', placeholder: 'Its new color, like "bright red"' },
        ],
      },
    },
  };
  const fromText = askFromText(recolor);
  assert.deepEqual(
    fromText.settings.map(setting => [setting.name, setting.type, setting.description]),
    [
      ['select', 'text', 'Find: What to change, like "the car"'],
      ['prompt', 'text', 'New color: Its new color, like "bright red"'],
    ],
  );
  assert.deepEqual(
    fromText.edit({ select: 'the girls bikini', prompt: 'yellow' }, () => undefined),
    {
      tool: 'alakazam.ai-tools.recolor',
      answers: { select: 'the girls bikini', prompt: 'yellow' },
    },
  );
  assert.equal(
    fromText.edit({ select: 'the girls bikini' }, () => undefined),
    undefined,
    'no color, so it only opens',
  );
  // A tool that needs a circle on the photo, or a picture, cannot run from words.
  assert.equal(askFromText({ ...recolor, panel: 'area' }), undefined);
  assert.equal(
    askFromText({
      ...recolor,
      photo: { ask: { button: 'Go', fields: [{ kind: 'picture', name: 'style', label: 'Style' }] } },
    }),
    undefined,
  );
});

test('a shape asked for crops to it, and only to a fixed shape', () => {
  assert.deepEqual(edit('action-crop', { shape: '1:1' }), { tool: 'action-crop', answers: { shape: '1:1' } });
  assert.equal(edit('action-crop', { shape: 'freeform' }), undefined);
  assert.equal(edit('action-crop', { shape: '3:2' }), undefined);
});

test("title bars take the person's words and a look, and hide the ready-made sub text under a title of their own", () => {
  const { loadTs, anything } = require('./load-ts.cjs');
  const natives = [
    '@abra/core/blend',
    '@abra/core/color',
    '@abra/core/image',
    '@abra/core/sprites',
    '@abra/core/table',
  ];
  const { decodeWords, STRIPE_AT } = loadTs('effects/stripe-overlay.ts', {
    ...Object.fromEntries(natives.map(name => [name, anything])),
    '@/src/lib/fonts/text-image': anything,
    '@/src/lib/native/native-handles': anything,
  });
  const titled = edit('overlay-stripes', { title: 'Summer 2026', look: 'Cherry' });
  assert.equal(titled.slider, 'overlay-stripes-settings');
  assert.equal(decodeWords(titled.value).title, 'Summer 2026');
  assert.equal(titled.value[STRIPE_AT.look], 1);
  assert.equal(titled.value[STRIPE_AT.showSub], 0);
  const both = edit('overlay-stripes', { title: 'Day One', subtitle: 'Beach Trip' });
  assert.deepEqual([decodeWords(both.value).title, decodeWords(both.value).subtitle], ['Day One', 'Beach Trip']);
  assert.equal(both.value[STRIPE_AT.showSub], 1);
  assert.equal(edit('overlay-stripes', { look: 'Purple' }), undefined, 'a look that is not one of them');
});

test('a color read from words is laid on the sliders as a swatch of that color would be', () => {
  const { loadTs } = require('./load-ts.cjs');
  const swatches = loadTs('lib/project/edit-sections/swatches.ts', {});
  const { swatchesOf } = swatches;
  const { colorFromText } = loadTs('lib/project/edit-sections/from-text.ts', {
    '@/src/lib/project/edit-sections/swatches': swatches,
  });
  const values = (hue, saturation, brightness) => [hue, undefined, undefined, saturation, brightness];
  const lipstick = colorFromText({ slider: 'slider-lipstick', description: 'the color of the lipstick', values });
  const [red] = swatchesOf([{ label: 'Red', color: '#cc1122' }], values);
  assert.deepEqual(
    lipstick.edit({ color: '#cc1122' }, () => undefined),
    {
      slider: 'slider-lipstick',
      set: { 0: red.values[0], 3: red.values[3], 4: red.values[4] },
    },
  );
  assert.equal(
    lipstick.edit({ color: 'red' }, () => undefined),
    undefined,
    'only a color in #rrggbb',
  );
});

test('a slider of several settings takes all that were read in one edit, the later part winning a shared place', () => {
  const { loadTs } = require('./load-ts.cjs');
  const swatches = loadTs('lib/project/edit-sections/swatches.ts', {});
  const { amountFromText, colorFromText, combinedFromText } = loadTs('lib/project/edit-sections/from-text.ts', {
    '@/src/lib/project/edit-sections/swatches': swatches,
  });
  const values = (hue, saturation, brightness) => [hue, undefined, undefined, saturation, brightness];
  const blush = combinedFromText(
    colorFromText({ slider: 'blush', description: 'color', values }),
    amountFromText({ slider: 'blush', name: 'size', description: 'size', min: 0.5, max: 3, at: 1 }),
    amountFromText({ slider: 'blush', name: 'colorfulness', description: 'vivid', min: 0, max: 1, at: 3 }),
  );
  assert.deepEqual(
    blush.settings.map(setting => setting.name),
    ['color', 'size', 'colorfulness'],
  );
  const edit = blush.edit({ color: '#cc1122', size: 50, colorfulness: 20 }, () => undefined);
  assert.equal(edit.slider, 'blush');
  assert.equal(edit.set[1], 1.75);
  assert.equal(edit.set[3], 0.2, 'the amount asked for wins over the one from the color');
  assert.deepEqual(
    blush.edit({ size: 0 }, () => undefined),
    { slider: 'blush', set: { 1: 0.5 } },
  );
  assert.equal(
    blush.edit({}, () => undefined),
    undefined,
  );
  assert.throws(() =>
    combinedFromText(
      amountFromText({ slider: 'a', description: '', min: 0, max: 1 }),
      amountFromText({ slider: 'a', description: '', min: 0, max: 1 }),
    ),
  );
});
