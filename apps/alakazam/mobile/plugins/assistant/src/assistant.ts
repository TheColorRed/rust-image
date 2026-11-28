import type { AiModel, EmbeddingLike } from '@abra/core';
import { app, release, type AssistantAnswer, type FindableControl } from '@alakazam/sdk';
import { rankControls } from './rank';

/**
 * The assistant: a person types what they want ("make the image brighter by 20%", "a gradient from red to blue") and it finds the control
 * they mean and sets it. Finding starts on the phone, with the text model (the `text-embedding` model, from the plugin that adds one): each
 * control's examples and the request become embeddings, and the controls whose examples are most like the request are the candidates.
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

/** The embedding of every example, kept between requests: the controls change only when plugins do. They are native, so freed when dropped. */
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

/** The controls ranked for `text`, best first, with the embeddings of their examples brought up to date. */
const rank = (controls: readonly FindableControl[], text: string) =>
  app.ai.withModel(OWNER, TEXT_MODEL, async model => {
    const examples = new Set(controls.flatMap(control => control.examples));
    for (const [example, embedding] of known) {
      if (!examples.has(example)) {
        known.delete(example);
        release(embedding);
      }
    }
    for (const example of examples) if (!known.has(example)) known.set(example, await embed(model, example));
    const asked = await embed(model, text);
    try {
      return rankControls(
        asked,
        controls.flatMap(control => control.examples.map(example => ({ control, embedding: known.get(example)! }))),
      );
    } finally {
      release(asked);
    }
  });

/**
 * Sets `control` from what the person asked: its settings read from `text` by the server, or, for a control that takes nothing from words
 * (a mood, Black & White, Flip), the control applied as it is. When neither works (offline, or the words name nothing it can use) the
 * control opens, for the person to set by hand. True when it was set.
 */
const use = async (control: FindableControl, text: string): Promise<boolean> => {
  if (control.settings?.length) {
    try {
      const read = await app.cloud.understand(text, { label: control.label, settings: control.settings });
      if (await app.controls.apply(control.key, read)) return true;
    } catch {
      // Offline, or the service could not read it: the control still opens, for the person to set by hand.
    }
  } else if (await app.controls.apply(control.key, {})) {
    return true;
  }
  app.controls.open(control.key);
  return false;
};

/** Words that can join two edits in one request ("…then…", "…and…", a comma). A request without one is one step, read as it is. */
const JOINS = /\b(then|and|also|after that|next)\b|[,;]/i;

/**
 * The separate edits in what the person asked, in order: "increase the brightness by 20% then decrease the contrast by 10%" is two. The
 * server splits it (it knows "black and white" is one), each step in the person's own words with its amount. One step when it looks like
 * one, or when the server cannot be reached.
 */
export const stepsOf = async (text: string): Promise<string[]> => {
  if (!JOINS.test(text)) return [text];
  try {
    const read = await app.cloud.understand(text, {
      label: 'photo editor',
      settings: [
        {
          name: 'steps',
          type: 'texts',
          description: 'each separate edit the person asked for, in the order they asked, each in their own words with its amount; one item when they asked for one thing',
        },
      ],
    });
    return Array.isArray(read.steps) && read.steps.length > 0 ? (read.steps as string[]) : [text];
  } catch {
    return [text];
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
 * what each does by its first examples, and that one on the device is better than one in the cloud), or `undefined` when the server could
 * not be asked (offline).
 */
const pick = async (text: string, candidates: readonly FindableControl[]): Promise<FindableControl | 'none' | undefined> => {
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
    .map(([name, control], at) => `${at + 1}. ${name}${control.cloud ? ', in the cloud' : ''}: ${control.examples.slice(0, 3).join('; ')}`)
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
    const matches = ranked.slice(0, SHOWN).map(({ control, score }) => ({ key: control.key, label: control.label, score }));
    const [best, next] = ranked;
    if (!best) return { matches, applied: null };
    const sure = best.score >= SURE_SCORE && (!next || best.score - next.score >= SURE_LEAD);
    const chosen = sure ? best.control : await pick(text, ranked.slice(0, CANDIDATES).map(match => match.control));
    if (chosen === 'none') return { matches, applied: null, unsupported: true };
    // Offline: the server could not pick, and a guess is not made on the person's photo, so the best few are offered.
    if (!chosen) return { matches, applied: null };
    // The picked control goes first among the suggestions, in case it could not be set and the person picks again.
    const ordered = [chosen, ...ranked.map(match => match.control).filter(control => control !== chosen)].slice(0, SHOWN);
    const offered = ordered.map(control => ({ key: control.key, label: control.label, score: ranked.find(match => match.control === control)!.score }));
    return { matches: offered, applied: (await use(chosen, text)) ? chosen.key : null };
  });
  queue = request.catch(() => undefined);
  return request;
};

export default assistant;
