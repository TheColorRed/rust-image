// The assistant phrases the app's controls list are enough for the shipped text model to find the control a person asks for. It checks every control a
// person can find by typing as the app has them: the app's own (the real `EDIT_SECTIONS`, with each control's `assistantPhrases`) and
// the plugins' (`assistant_phrases` in each `plugin.yml`), ranked by the Assistant plugin's own `rankControls`
// (`plugins/assistant/src/rank.ts`). The requests are worded differently from every phrase, so this checks meaning, not shared words.
// When one is missed, add an assistant phrase that covers the idea, not a copy of the request.
//
// Some requests are close between two controls (Remove Objects and Remove Background both take things away), so a person is shown the best
// few when the scores are close. The test asks for the right control among the best SHOWN, and prints how often it came first.
//
// The model runs in the library through the Node bindings (`packages/node/alakazam`): build them with `npm run build -w @alakazam/core`.
// Run with `node --test tests/routing.test.cjs` from `apps/alakazam/mobile`.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { parse } = require('yaml');
const { editSections, loadTs } = require('./load-ts.cjs');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const MODEL = path.join(__dirname, '..', 'plugins/ai-bge-small-en/bge_small_en_v1_5.onnx');
const ADDON = path.join(ROOT, 'packages/node/alakazam/tmp/alakazam.node');

/** How many controls a person is offered when the best ones score close together. */
const SHOWN = 3;

globalThis.__DEV__ = false;

test('a target followed by an operation stays one assistant step', async () => {
  const { stepsOf } = loadTs('../plugins/assistant/src/assistant.ts', {
    '@alakazam/sdk': { app: {}, release() {} },
    './rank': { rankControls() {} },
  });
  assert.deepEqual(await stepsOf('find the water and make it red'), ['find the water and make it red']);
  assert.deepEqual(await stepsOf('select the car then paint it blue'), ['select the car then paint it blue']);
});

test('asking for all the tools of a kind is a step for each of them, even those the text model left out', () => {
  const { withEveryTool } = loadTs('../plugins/assistant/src/assistant.ts', {
    '@alakazam/sdk': { app: {}, release() {} },
    './rank': { rankControls() {} },
  });
  const places = new Map([
    ['Beauty > Makeup', ['Lipstick', 'Brow Highlight', 'Highlighter']],
    ['Beauty > Skin', ['Tan', 'Smooth']],
    ['Adjustments', ['Brightness']],
  ]);
  // The ones it left out follow the last it named, in its words; Brow Highlight is not taken for Highlighter.
  assert.deepEqual(
    withEveryTool('apply all the makeup in pink', ['apply pink Lipstick', 'apply pink Brow Highlight'], places),
    ['apply pink Lipstick', 'apply pink Brow Highlight', 'apply pink Highlighter'],
  );
  // None named: each tool takes the person's words, where the step was, and a whole tab covers the groups in it.
  assert.deepEqual(
    withEveryTool('brighten it, then all the beauty tools', ['brighten it', 'all the beauty tools'], places),
    [
      'brighten it',
      'Lipstick: all the beauty tools',
      'Brow Highlight: all the beauty tools',
      'Highlighter: all the beauty tools',
      'Tan: all the beauty tools',
      'Smooth: all the beauty tools',
    ],
  );
  // A step the model dropped is added at the end, from where it was asked; "all of it" names no kind of tool.
  assert.deepEqual(withEveryTool('sharpen, then apply all the skin tools', ['sharpen'], places), [
    'sharpen',
    'Tan: all the skin tools',
    'Smooth: all the skin tools',
  ]);
  assert.deepEqual(withEveryTool('make all of it brighter', ['make all of it brighter'], places), [
    'make all of it brighter',
  ]);
});

/** The controls the plugins add, with their assistant_phrases, as the app reads them from each `plugin.yml`. */
const pluginControls = () =>
  fs
    .readdirSync(path.join(__dirname, '..', 'plugins'))
    .map(folder => path.join(__dirname, '..', 'plugins', folder, 'plugin.yml'))
    .filter(file => fs.existsSync(file))
    .flatMap(file => parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).contributes?.controls ?? [])
    .flatMap(group => group.items)
    .map(control => {
      assert.equal(control.examples, undefined, `${control.path} must use assistant_phrases instead of examples`);
      return control;
    })
    .filter(control => control.assistant_phrases?.length)
    .map(control => ({
      key: control.entry,
      label: control.path.split('/').pop(),
      assistantPhrases: control.assistant_phrases,
    }));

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
  ['my picture is covered in fuzzy specks from low light', 'Smooth Noise'],
  ['clean the white flecks off this old scan', 'Remove Dust'],
  ['smooth the rough texture without making it blurry', 'Soften'],
  ['blur the picture but preserve its outlines', 'Blur (Sharp Edges)'],
  ['the sky is washed out but the subject is too dark', 'Bright & Dark Areas'],
  ['make the quiet colors richer but leave skin natural', 'Boost Color'],
  ['make this into only two tones with no gray', 'Black & White Only'],
  ['reduce this to a few blocky printed colors', 'Flat Colors'],
  ['give me warm late afternoon light', 'Golden Hour'],
  ['make this feel like an old detective movie', 'Noir'],
  ['give it a gloomy cinematic mood', 'Moody'],
  ['soften the blacks into a pale matte look', 'Fade'],
  ['make it a warm brown old photograph', 'Sepia'],
  ['make it hazy and romantic like a dream', 'Dreamy'],
  ['make the weather look gray and overcast', 'Cloudy'],
  ['give this deep blue late-night shadows', 'Midnight'],
  ['make the colors feel coastal and turquoise', 'Ocean'],
  ['give this mossy woodland colors', 'Forest'],
  ['take away the warmth and make it chilly blue', 'Cold'],
  ['make it bright and cheerful like a summer day', 'Sunny'],
  ['give it a harsh muted war-movie style', 'Bleach Bypass'],
  ['add soft glowing circles behind the person', 'Bokeh'],
  ['make the subject glow out of deep shadows like a painting', 'Chiaroscuro'],
  ['make everything gray except the yellow car', 'Color Splash'],
  ['make it look like a dark blue architectural print', 'Cyanotype'],
  ['give it the colors of old developed film', 'Faded Film'],
  ['make colored lines shift like a damaged video', 'Glitch Art'],
  ['make the leaves bright white and dreamy', 'Infrared'],
  ['make it look seen through green goggles at night', 'Night Vision'],
  ['make a bright comic-book portrait poster', 'Pop Art'],
  ['make the shadows blue and the bright parts orange', 'Split Tone'],
  ['turn hot things yellow and cool things purple', 'Thermal'],
  ['add a retro sunset with a glowing purple grid', 'Vaporwave'],
  ['add a two-color light fading across the image', 'Gradient'],
  ['put a blue heading and a smaller subtitle on a bar', 'Title Bars'],
  ['turn it upside down by swapping the top and bottom', 'Flip Vertical'],
  ['tip the picture anticlockwise a quarter turn', 'Rotate Left'],
  ['make the whole picture half as big', 'Scale'],
  // The plugins' controls.
  ['generate a dog', 'Generate'],
  ['put a bird on the branch', 'Generate'],
  ['wipe this whole corner clean with AI', 'Erase'],
  ['let the AI erase this large part', 'Erase'],
  ['swap the coffee mug for a teacup', 'Replace'],
  ['turn his sneakers into boots', 'Replace'],
  ['change her jacket to red', 'Recolor'],
  ['I want the car to be black instead', 'Recolor'],
  ['crop the image to the person’s face', 'Crop'],
  ['remove all of the moles on the person’s face', 'Blemish'],
  ['color the flowers red', 'Recolor'],
  ['fix the red-eye on the people', 'Red Eye'],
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
  ['find and remove the pumpkins', 'Remove Objects'],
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

test('every findable control has broad, distinct assistant phrase coverage', () => {
  const { findableControls } = loadTs('lib/ai/find-control.ts', {});
  const controls = [...findableControls(editSections()), ...pluginControls()];
  const sparse = [];
  const repeated = [];
  for (const control of controls) {
    if (control.assistantPhrases.length < 7) sparse.push(`${control.label}: ${control.assistantPhrases.length}`);
    const normalized = control.assistantPhrases.map(phrase => phrase.trim().toLowerCase());
    if (new Set(normalized).size !== normalized.length) repeated.push(control.label);
  }
  assert.deepEqual(
    sparse,
    [],
    'each findable control should have at least seven distinct ways a person might ask for it',
  );
  assert.deepEqual(repeated, [], 'each findable control should not repeat an assistant phrase');
});

test(
  'requests find the control they ask for',
  { skip: !fs.existsSync(ADDON) && 'build the Node bindings first' },
  () => {
    const { AiModel } = require(ADDON);
    const { findableControls } = loadTs('lib/ai/find-control.ts', {});
    const { rankControls } = loadTs('../plugins/assistant/src/rank.ts', {});
    const model = AiModel.load(MODEL);

    const controls = [...findableControls(editSections()), ...pluginControls()];
    assert.ok(controls.length >= 50, `the app's controls have assistantPhrases: ${controls.length}`);
    const assistantPhrases = controls.flatMap(control =>
      control.assistantPhrases.map(phrase => ({ control, embedding: model.runText(phrase) })),
    );

    const wrong = [];
    let first = 0;
    for (const [request, wanted] of REQUESTS) {
      assert.ok(
        controls.some(control => control.label === wanted),
        `no control ${wanted} has assistant phrases`,
      );
      const ranked = rankControls(model.runText(request), assistantPhrases);
      const place = ranked.findIndex(match => match.control.label === wanted);
      const line = `${JSON.stringify(request)} -> ${ranked[0].control.label} ${ranked[0].score.toFixed(3)} (next ${ranked[1].control.label} ${ranked[1].score.toFixed(3)})`;
      if (place === 0) first++;
      else if (place >= 0 && place < SHOWN) console.log(`  ${wanted} was number ${place + 1}: ${line}`);
      else wrong.push(`${line}, wanted ${wanted}`);
    }
    console.log(`first for ${first} of ${REQUESTS.length} requests, over ${controls.length} controls`);
    assert.deepEqual(wrong, [], `not among the best ${SHOWN}`);
  },
);
