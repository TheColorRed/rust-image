// The examples the app's controls list are enough for the shipped text model to find the control a person asks for. It checks every control a
// person can find by typing as the app has them: the app's own (the real `EDIT_SECTIONS`, with the `examples` of each control) and the
// plugins' (the `examples` in each `plugin.yml`), ranked by the app's own `rankControls`. The requests are worded differently from every
// example, so this checks meaning, not shared words. When one is missed, add an example that covers the idea, not a copy of the request.
//
// Some requests are close between two controls (Remove Objects and Remove Background both take things away), so a person is shown the best
// few when the scores are close. The test asks for the right control among the best SHOWN, and prints how often it came first.
//
// The model runs in the library through the Node bindings (`packages/node/alakazam`): build them with `npm run build -w @alakazam/core`.
// Run with `node --test tests/routing.test.cjs` from `apps/alakazam/mobile`.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { parse } = require('yaml');
const { loadTs } = require('./load-ts.cjs');
const babel = require(
  require.resolve('@babel/core', {
    paths: [path.dirname(require.resolve('@react-native/babel-preset'))],
  }),
);

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const MODEL = path.join(ROOT, 'packages/ai/text-embedding/plugins/ai-bge-small-en/bge_small_en_v1_5.onnx');
const ADDON = path.join(ROOT, 'packages/node/alakazam/tmp/alakazam.node');

/** How many controls a person is offered when the best ones score close together. */
const SHOWN = 3;

globalThis.__DEV__ = false;

/** Stands in for anything the sections import that is not a section: it can be called, built, read and turned into text, and does nothing. */
const anything = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

/**
 * Loads the app's edit sections as they are, with every control and its examples: the files of `src/lib/project/edit-sections` are their
 * real code, and everything else they import is a stand-in, because only the controls are read, never run.
 */
const editSections = () => {
  const loaded = new Map();
  const load = specifier => {
    const file = path.join(__dirname, '..', 'src', specifier.replace(/^@\/src\//, ''));
    const filename = fs.existsSync(`${file}.ts`) ? `${file}.ts` : path.join(file, 'index.ts');
    if (loaded.has(filename)) return loaded.get(filename).exports;
    const module = { exports: {} };
    loaded.set(filename, module);
    const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
      filename,
      babelrc: false,
      configFile: false,
      presets: ['module:@react-native/babel-preset'],
    });
    vm.runInThisContext(`(function (module, exports, require) {${code}\n})`)(module, module.exports, imported =>
      imported.startsWith('@babel/runtime/helpers/')
        ? require(imported)
        : imported.startsWith('@/src/lib/project/edit-sections')
          ? load(imported)
          : anything,
    );
    return module.exports;
  };
  return load('@/src/lib/project/edit-sections').EDIT_SECTIONS;
};

/** The controls the plugins add, with their examples, as the app reads them from each `plugin.yml`. */
const pluginControls = () =>
  fs
    .readdirSync(path.join(__dirname, '..', 'plugins'))
    .map(folder => path.join(__dirname, '..', 'plugins', folder, 'plugin.yml'))
    .filter(file => fs.existsSync(file))
    .flatMap(file => parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')).contributes?.controls ?? [])
    .flatMap(group => group.items)
    .filter(control => control.examples?.length)
    .map(control => ({ key: control.entry, label: control.path.split('/').pop(), examples: control.examples }));

const REQUESTS = [
  // The app's own controls.
  ['make a gradient', 'Gradient'],
  ['purple to orange wash across the picture', 'Gradient'],
  ['put a headline across the top', 'Title Bars'],
  ['my picture is way too dark', 'Brightness'],
  ['the photo looks flat and lifeless, the darks are not dark enough', 'Contrast'],
  ["I can't see anything in the shadows", 'Bright & Dark Areas'],
  ['turn the color down', 'Colorfulness'],
  ['make it blurry', 'Blur'],
  ['my night photo is full of grain', 'Smooth Noise'],
  ['old scanned photo with specks', 'Remove Dust'],
  ['make it black and white', 'Black & White'],
  ['make it look like a photo negative', 'Flip Colors'],
  ['just make it look good', 'Auto Fix'],
  ['the photo is too yellow', 'Auto Colors'],
  ['dark fade around the corners', 'Vignette'],
  ['cozy warm tones', 'Warm'],
  ['old timey photo', 'Vintage'],
  ['ice cold blue look', 'Frost'],
  ['make it sharper', 'Sharpen'],
  ['keep her red dress in color and make everything else gray', 'Color Splash'],
  ['make it look like a broken TV', 'Glitch Art'],
  ['heat camera look', 'Thermal'],
  ['80s retro synth look', 'Vaporwave'],
  ['turn it 90 degrees', 'Rotate Right'],
  ['mirror it', 'Flip Horizontal'],
  ['cut it down to a square', 'Crop'],
  // The plugins' controls.
  ['generate a dog', 'Generate'],
  ['put a bird on the branch', 'Generate'],
  ['wipe this whole corner clean with AI', 'Erase'],
  ['let the AI erase this large part', 'Erase'],
  ['swap the coffee mug for a teacup', 'Replace'],
  ['turn his sneakers into boots', 'Replace'],
  ['change her jacket to red', 'Recolor'],
  ['I want the car to be black instead', 'Recolor'],
  ['remove the background', 'Remove Background'],
  ['just me with nothing behind me', 'Remove Background'],
  ['make it look like a Van Gogh painting', 'Restyle'],
  ['give the photo a Pixar look', 'Restyle'],
  ['I drew a house, make it look like a real one', 'Sketch to Picture'],
  ['turn my scribble into a realistic image', 'Sketch to Picture'],
  ['make my photo look like the one I took last summer', 'Style from a Photo'],
  ['borrow the mood of another picture', 'Style from a Photo'],
  ['delete the guy walking behind us', 'Remove Objects'],
  ['can you get rid of the power lines', 'Remove Objects'],
  ['my cheeks are red and splotchy', 'Even Skin Tone'],
  ['make my complexion more uniform', 'Even Skin Tone'],
  ["I look pale, make me look like I've been at the beach", 'Tan'],
  ['bronzed skin like a vacation', 'Tan'],
  ['can you make me a shade fairer', 'Lighten and Darken'],
  ['make my skin a little deeper in tone', 'Lighten and Darken'],
  ['make my face less wrinkly', 'Smooth'],
  ['soft flawless skin like a magazine', 'Smooth'],
  ['my smile looks stained', 'Teeth Whitening'],
  ['make my teeth pearly white', 'Teeth Whitening'],
  ['the camera flash made her pupils glow red', 'Red Eye'],
  ['demon eyes from the flash', 'Red Eye'],
  ['cover up the zit on my chin', 'Blemish'],
  ['remove the breakout on my forehead', 'Blemish'],
  ['turn my hair red', 'Hair'],
  ['I want to go platinum', 'Hair'],
  ['give her a bold lip', 'Lipstick'],
  ['berry colored mouth', 'Lipstick'],
  ['make her mouth shape more defined', 'Lip Liner'],
  ['a crisp border around the lips', 'Lip Liner'],
  ['cat eye makeup', 'Eyeliner'],
  ['a dramatic flick at the corner of the eye', 'Eyeliner'],
  ['purple on her eyelids', 'Eyeshadow'],
  ['glittery lids for a party', 'Eyeshadow'],
  ['lighten the area just below my eyebrows', 'Brow Highlight'],
  ['a bright spot under the arch of the brow', 'Brow Highlight'],
  ['I look tired, hide the shadows under my eyes', 'Concealer'],
  ["I didn't sleep, fix my under eyes", 'Concealer'],
  ['I want flushed cheeks', 'Blush'],
  ['a little rose on the apples of my cheeks', 'Blush'],
  ['make my cheekbones catch the light', 'Highlighter'],
  ['a luminous sheen on my face', 'Highlighter'],
  ['give me a sharper jaw', 'Face Shaping'],
  ['make my face more sculpted', 'Face Shaping'],
];

test('requests find the control they ask for', { skip: !fs.existsSync(ADDON) && 'build the Node bindings first' }, () => {
  const { AiModel } = require(ADDON);
  const { findableControls, rankControls } = loadTs('lib/ai/find-control.ts', {});
  const model = AiModel.load(MODEL);

  const controls = [...findableControls(editSections()), ...pluginControls()];
  assert.ok(controls.length >= 50, `the app's controls have examples: ${controls.length}`);
  const examples = controls.flatMap(control => control.examples.map(example => ({ control, embedding: model.runText(example) })));

  const wrong = [];
  let first = 0;
  for (const [request, wanted] of REQUESTS) {
    assert.ok(controls.some(control => control.label === wanted), `no control ${wanted} has examples`);
    const ranked = rankControls(model.runText(request), examples);
    const place = ranked.findIndex(match => match.control.label === wanted);
    const line = `${JSON.stringify(request)} -> ${ranked[0].control.label} ${ranked[0].score.toFixed(3)} (next ${ranked[1].control.label} ${ranked[1].score.toFixed(3)})`;
    if (place === 0) first++;
    else if (place >= 0 && place < SHOWN) console.log(`  ${wanted} was number ${place + 1}: ${line}`);
    else wrong.push(`${line}, wanted ${wanted}`);
  }
  console.log(`first for ${first} of ${REQUESTS.length} requests, over ${controls.length} controls`);
  assert.deepEqual(wrong, [], `not among the best ${SHOWN}`);
});
