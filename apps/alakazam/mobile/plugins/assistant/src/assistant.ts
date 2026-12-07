import type { AiModel, EmbeddingLike } from '@abra/core';
import { app, release, type AssistantAnswer, type FindableControl } from '@alakazam/sdk';
import { rankControls } from './rank';

/**
 * The assistant: a person types what they want ("make the image brighter by 20%", "a gradient from red to blue") and it finds the control
 * they mean and sets it. Finding starts on the phone, with the text model (the `text-embedding` model, from the plugin that adds one): each
 * control's assistant phrases and the request become embeddings, and the controls whose phrases are most like the request are the candidates.
 * Words alike are not a tool that can do it ("make her older" is like "make it look old"), so the server then picks the one candidate that
 * does what was asked, or none. Setting it is in the cloud too (`app.cloud.understand`), which reads the control's settings out of the words;
 * the control then makes the edit itself (`app.controls.apply`), as one step to undo. A tool on the device is preferred to one that sends
 * the photo to a paid cloud service (`cloud`) when both do it.
 */

/** Who holds the text model while the assistant uses it. */
const OWNER = 'alakazam.assistant';
/** The model the assistant asks for: any plugin's model with this id. */
const TEXT_MODEL = 'text-embedding';
/** How many controls are offered when it is not clear which one was meant. */
const SHOWN = 3;
/** How many of the best controls the server picks from. */
const CANDIDATES = 5;
/**
 * A match so clear that the server is not asked to pick (it saves a call): the best control scores at least `SURE_SCORE` and beats the next
 * by at least `SURE_LEAD` ("make it brighter" is Brightness at 1.0). Requests no tool can do score 0.74 to 0.80 with the shipped model, and
 * the right control is often within 0.03 of a cousin, so anything less sure is the server's to pick.
 */
const SURE_SCORE = 0.95;
const SURE_LEAD = 0.05;
/** How much a tool that sends the photo to a paid cloud service loses in the ranking, so a tool on the device wins a near tie. */
const CLOUD_PENALTY = 0.02;

/** The embedding of every assistant phrase, kept between requests: the controls change only when plugins do. They are native, so freed when dropped. */
const known = new Map<string, EmbeddingLike>();

/** Requests one after another, so two at once never make the same embedding twice. */
let queue: Promise<unknown> = Promise.resolve();

/** The embedding of `text`. The output it comes in is freed; the caller frees the embedding. */
const embed = async (model: AiModel, text: string): Promise<EmbeddingLike> => {
  const output = await model.runText(text);
  try {
    return output.embedding();
  } finally {
    release(output);
  }
};

/** The controls ranked for `text`, best first, with their assistant phrase embeddings brought up to date. */
const rank = (controls: readonly FindableControl[], text: string) =>
  app.ai.withModel(OWNER, TEXT_MODEL, async model => {
    const phrases = new Set(controls.flatMap(control => control.assistantPhrases));
    for (const [phrase, embedding] of known) {
      if (!phrases.has(phrase)) {
        known.delete(phrase);
        release(embedding);
      }
    }
    for (const phrase of phrases) if (!known.has(phrase)) known.set(phrase, await embed(model, phrase));
    const asked = await embed(model, text);
    try {
      return rankControls(
        asked,
        controls.flatMap(control =>
          control.assistantPhrases.map(phrase => ({ control, embedding: known.get(phrase)! })),
        ),
      );
    } finally {
      release(asked);
    }
  });

/**
 * Sets `control` from what the person asked: settings and an optional target description are read from `text`, the target is found in the
 * current image, and the app translates it into the geometry the control requested. When neither works (offline, or the words name nothing
 * it can use), the control opens for the person to set by hand. True when it was set.
 */
const use = async (control: FindableControl, text: string): Promise<boolean> => {
  let read = {};
  if (control.settings?.length) {
    try {
      read = await app.cloud.understand(text, { label: control.label, settings: control.settings });
    } catch {
      // Offline, or the service could not read it: the control still opens, for the person to set by hand.
      app.controls.open(control.key);
      return false;
    }
  }

  let locations;
  if (control.assistantTarget) {
    const field = control.assistantTarget.setting ?? 'target';
    const query = (read as Record<string, unknown>)[field];
    const image = app.editor.currentImage();
    if (typeof query !== 'string' || !image) {
      app.controls.open(control.key);
      return false;
    }
    try {
      locations = await app.cloud.find(query, image);
      if (locations.length === 0) {
        app.controls.open(control.key);
        return false;
      }
    } catch {
      app.controls.open(control.key);
      return false;
    }
  }

  if (await app.controls.apply(control.key, read, locations)) return true;
  app.controls.open(control.key);
  return false;
};

/** Words that can join two edits in one request ("…then…", "…and…", a comma). A request without one is one step, read as it is. */
const JOINS = /\b(then|and|also|after that|next)\b|[,;]/i;
/** Words that ask for a whole kind of tool at once ("apply all the makeup tools"), which is a step for each of them. */
const EVERY = /\b(all|every|each)\b/i;
/** A located target followed by one operation is one edit, not two unrelated steps. */
const TARGETED_OPERATION = /\b(find|select)\b[\s\S]*\b(and|then)\b/i;

/** The tools by where they are, such as "Beauty > Makeup" to Lipstick, Blush and the rest. */
const toolsByPlace = (): Map<string, string[]> => {
  const places = new Map<string, string[]>();
  for (const control of app.controls.findable()) {
    const labels = places.get(control.place) ?? [];
    if (!labels.includes(control.label)) labels.push(control.label);
    places.set(control.place, labels);
  }
  return places;
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The longest of `labels` that `step` names ("apply pink Brow Highlight" names Brow Highlight, not Highlighter), if any. */
const namedIn = (step: string, labels: readonly string[]) =>
  labels.filter(label => new RegExp(`\\b${escaped(label)}\\b`, 'i').test(step)).sort((a, b) => b.length - a.length)[0];

/**
 * `steps` with a step for every tool of each place that `text` asks for all of by its name ("all the makeup" is every tool in Beauty >
 * Makeup, "all the beauty tools" every tool in Beauty and the groups in it). The text model names some of them and leaves others out, so
 * the ones it left out are added after the last it named, in the same words with the tool's name changed. When it named none, each tool
 * gets a step of its own with the person's words, in place of the step that names the kind, or at the end.
 */
export const withEveryTool = (
  text: string,
  steps: readonly string[],
  places: ReadonlyMap<string, readonly string[]>,
): string[] => {
  const out = [...steps];
  const expanded = new Set<string>();
  for (const [place, labels] of places) {
    const kinds = place.split(' > ').map(escaped).join('|');
    const asked = new RegExp(`\\b(all|every|each)( of)?( the| my| her| his| their)? (${kinds})s?\\b`, 'i');
    if (!asked.test(text)) continue;
    const named = out.map((step, at) => ({ at, label: namedIn(step, labels) })).filter(each => each.label);
    const missing = labels.filter(label => !named.some(each => each.label === label));
    if (missing.length === 0) continue;
    const last = named[named.length - 1];
    if (last) {
      const like = out[last.at];
      const made = missing.map(label => like.replace(new RegExp(`\\b${escaped(last.label!)}\\b`, 'i'), label));
      out.splice(last.at + 1, 0, ...made);
    } else {
      // Only one of the person's own steps is made into the tools, never a step made here from it for another place.
      const at = out.findIndex(step => steps.includes(step) && asked.test(step));
      const words = at < 0 ? text.slice(asked.exec(text)!.index) : out[at];
      if (at >= 0) expanded.add(words);
      out.splice(at < 0 ? out.length : at, 0, ...labels.map(label => `${label}: ${words}`));
    }
  }
  return out.filter(step => !expanded.has(step));
};

/**
 * The separate edits in what the person asked, in order: "increase the brightness by 20% then decrease the contrast by 10%" is two, and
 * "apply all the makeup tools in pink" is one for each makeup tool. The server splits it (it knows "black and white" is one), each step in
 * the person's own words with its amount. One step when it looks like one, or when the server cannot be reached.
 */
export const stepsOf = async (text: string): Promise<string[]> => {
  const every = EVERY.test(text);
  if ((!JOINS.test(text) && !every) || TARGETED_OPERATION.test(text)) return [text];
  const places = every ? toolsByPlace() : new Map<string, string[]>();
  try {
    const read = await app.cloud.understand(text, {
      label: 'photo editor',
      settings: [
        {
          name: 'steps',
          type: 'texts',
          description:
            'each separate edit the person asked for, in the order they asked, each in their own words with only the amounts they gave (never ' +
            'add one); keep a target and its new color together as one item, such as "find the water and make it red"; keep changes to ' +
            'something they just added or named in the same item as it, such as "apply hot pink blush then soften it to 0.2" being one item ' +
            '"apply hot pink blush with softness 0.2" and "add red lipstick and make it stronger" being one item "add strong red lipstick"; ' +
            'each item must make sense alone, so never leave "it", "them" or "that" in an item, name what it means instead; one item when ' +
            'they asked for one thing' +
            (every
              ? '; when they ask for all the tools of a kind, make one item for each of those tools, naming the tool and carrying the colors ' +
                'and amounts they gave, such as "apply all the makeup in pink" being "apply pink Lipstick", "apply pink Lip Liner" and so on. ' +
                `The tools, by where they are: ${[...places].map(([place, labels]) => `${place}: ${labels.join(', ')}`).join('. ')}`
              : ''),
        },
      ],
    });
    if (!Array.isArray(read.steps) || read.steps.length === 0) return withEveryTool(text, [text], places);
    return withEveryTool(text, read.steps as string[], places);
  } catch {
    return withEveryTool(text, [text], places);
  }
};

/**
 * Sets the control `key` that the person picked from the assistant's offer, from what they asked in the first place, as the assistant
 * would have if it had been sure: "decrease the brightness by 50%", then Brightness picked, sets Brightness to -50.
 */
export const useMatch = (key: string, text: string): Promise<boolean> => {
  const control = app.controls.findable().find(each => each.key === key);
  if (!control) return Promise.resolve(app.controls.open(key));
  const request = queue.then(() => use(control, text));
  queue = request.catch(() => undefined);
  return request;
};

/**
 * The one of `candidates` that does what `text` asks, as the server picks it: a control, `'none'` when none of them can do it (it is told
 * what each does by its first assistant phrases, and that one on the device is better than one in the cloud), or `undefined` when the server could
 * not be asked (offline).
 */
const pick = async (
  text: string,
  candidates: readonly FindableControl[],
): Promise<FindableControl | 'none' | undefined> => {
  // Each candidate by a name the server can answer with; two controls with the same name are told apart by a number.
  const named = new Map<string, FindableControl>();
  for (const control of candidates) {
    let name = control.label;
    for (let count = 2; named.has(name); count++) name = `${control.label} ${count}`;
    named.set(name, control);
  }
  // In the order the phone ranked them, each with what people ask it for: told that the first are the closest, the model takes the first
  // that can do it instead of a far one whose name sounds right (Remove Background for "remove the person in the background").
  const described = [...named]
    .map(
      ([name, control], at) =>
        `${at + 1}. ${name}${control.cloud ? ', in the cloud' : ''}: ${control.assistantPhrases.slice(0, 3).join('; ')}`,
    )
    .join('. ');
  try {
    const read = await app.cloud.understand(
      text,
      {
        label: 'photo editor',
        settings: [
          {
            name: 'tool',
            type: 'choice',
            description:
              'the tool that does what the person asked. The tools are listed from the closest match to the words down, with what people ' +
              'ask each for; choose the first one that can do what was asked. When a tool on the device and one in the cloud can both do it, ' +
              'choose the one on the device. Answer none only when none of them can do it at all (changing the age or body of a person, or a ' +
              `question that is not an edit). The tools: ${described}`,
            options: [...named.keys(), 'none'],
          },
        ],
      },
      // A choice that needs judgement: the careful model got 20 of 20 test picks right, the quick one 16.
      { careful: true },
    );
    // A tool left out is the model saying none of them fits.
    return typeof read.tool === 'string' && named.has(read.tool) ? named.get(read.tool)! : 'none';
  } catch {
    return undefined;
  }
};

/**
 * Finds the control `text` asks for and sets it when it can tell which one and how. When no tool can do it, nothing changes and the answer
 * says so (`unsupported`); when it cannot tell (offline, so the server cannot pick), it answers with the best few to choose from.
 */
const assistant = (text: string): Promise<AssistantAnswer> => {
  const request = queue.then(async (): Promise<AssistantAnswer> => {
    const ranked = (await rank(app.controls.findable(), text.trim()))
      .map(match => ({ ...match, score: match.control.cloud ? match.score - CLOUD_PENALTY : match.score }))
      .sort((a, b) => b.score - a.score);
    const matches = ranked
      .slice(0, SHOWN)
      .map(({ control, score }) => ({ key: control.key, label: control.label, score }));
    const [best, next] = ranked;
    if (!best) return { matches, applied: null };
    const sure = best.score >= SURE_SCORE && (!next || best.score - next.score >= SURE_LEAD);
    const chosen = sure
      ? best.control
      : await pick(
          text,
          ranked.slice(0, CANDIDATES).map(match => match.control),
        );
    if (chosen === 'none') return { matches, applied: null, unsupported: true };
    // Offline: the server could not pick, and a guess is not made on the person's photo, so the best few are offered.
    if (!chosen) return { matches, applied: null };
    // The picked control goes first among the suggestions, in case it could not be set and the person picks again.
    const ordered = [chosen, ...ranked.map(match => match.control).filter(control => control !== chosen)].slice(
      0,
      SHOWN,
    );
    const offered = ordered.map(control => ({
      key: control.key,
      label: control.label,
      score: ranked.find(match => match.control === control)!.score,
    }));
    return { matches: offered, applied: (await use(chosen, text)) ? chosen.key : null };
  });
  queue = request.catch(() => undefined);
  return request;
};

export default assistant;
