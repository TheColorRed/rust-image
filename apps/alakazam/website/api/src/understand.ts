import { BedrockRuntimeClient, ConverseCommand, ValidationException } from '@aws-sdk/client-bedrock-runtime';
import type { Context } from 'hono';
import { env } from 'hono/adapter';

/**
 * Reads the settings of one control of the app out of what a person typed, with a small text model on Amazon Bedrock: "make the image
 * brighter by 20%" gives the Brightness control `{ amount: 20 }`. The app has already found the control (on the phone), so the model only
 * fills in that control's settings, which keeps each request small and cheap. Nothing here knows a control: the app describes the settings,
 * and every answer is checked against that description before it is sent back, because a small model sometimes gets the form wrong.
 */

/** The cheapest Bedrock text model that reads a request well: Google Gemma 3 4B, $0.04 / $0.08 per million tokens in and out (us-east-1). */
export const TEXT_MODEL = 'google.gemma-3-4b-it';
/**
 * The model for a `careful` request, one that needs judgement more than reading: picking the tool that does what was asked from a few, or
 * none. Google Gemma 3 27B ($0.23 / $0.38 per million tokens) got 20 of 20 such picks right where the 4B got 16 (2026-11-27), at the same
 * speed, for about $0.0001 a pick.
 */
export const CAREFUL_MODEL = 'google.gemma-3-27b-it';

/** One setting of a control, as the app describes it. */
export type Setting =
  | { name: string; type: 'number'; description: string; min: number; max: number }
  | { name: string; type: 'color' | 'colors' | 'point' | 'text' | 'texts'; description: string }
  | { name: string; type: 'choice'; description: string; options: string[] };

export type UnderstandRequest = {
  /** What the person typed. */
  text: string;
  /** The control the app found for it: the name a person sees, and its settings. */
  control: { label: string; settings: Setting[] };
  /** Read with the careful model (`CAREFUL_MODEL`), for a request that needs judgement, such as picking a tool or none. */
  careful?: boolean;
};

/** What can be read: each setting the person mentioned, by name. A setting they did not mention is left out. */
export type Settings = Record<string, number | string | string[] | [number, number]>;

/** The longest request text taken. A request is a sentence; anything far longer is not one. */
const MAX_TEXT = 500;
/** The most settings a control can describe. */
const MAX_SETTINGS = 20;
/** The largest request body. */
export const MAX_UNDERSTAND_BODY_BYTES = 20_000;

/** How each kind of setting is written in the prompt and in the answer. */
const FORMS: Record<Setting['type'], string> = {
  number: 'a number',
  color: 'a color as "#rrggbb"',
  colors: 'a list of colors as "#rrggbb", in order',
  point: 'a place on the photo as [x, y], each from 0 to 1, where [0, 0] is the top left',
  text: 'text',
  texts: 'a list of texts, in order',
  choice: 'one of the options',
};

const describe = (setting: Setting) => {
  const form =
    setting.type === 'number'
      ? `a number from ${setting.min} to ${setting.max}`
      : setting.type === 'choice'
        ? `one of ${setting.options.map(option => JSON.stringify(option)).join(', ')}`
        : FORMS[setting.type];
  return `- ${setting.name}: ${setting.description} (${form})`;
};

const prompt = ({ text, control }: UnderstandRequest) =>
  [
    `Fill in the settings of the photo editing control "${control.label}" from what the person asked. Answer with only a JSON object, no other text.`,
    '',
    'Settings:',
    ...control.settings.map(describe),
    '',
    'Leave out a setting the person did not mention. Do not guess.',
    '',
    `The person asked: ${JSON.stringify(text)}`,
  ].join('\n');

/** The JSON object in the model's answer, which may come inside a Markdown code block or with words around it. */
const jsonIn = (answer: string): unknown => {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(answer.slice(start, end + 1));
  } catch {
    return undefined;
  }
};

const COLOR = /^#[0-9a-f]{6}$/i;

/** One value the model gave, if it is the form the setting asks for; numbers are kept inside the setting's range. */
const checked = (setting: Setting, value: unknown): Settings[string] | undefined => {
  switch (setting.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? Math.min(setting.max, Math.max(setting.min, value)) : undefined;
    case 'color':
      return typeof value === 'string' && COLOR.test(value) ? value.toLowerCase() : undefined;
    case 'colors':
      return Array.isArray(value) && value.length > 0 && value.every(color => typeof color === 'string' && COLOR.test(color))
        ? value.map(color => color.toLowerCase())
        : undefined;
    case 'point':
      return Array.isArray(value) && value.length === 2 && value.every(part => typeof part === 'number' && Number.isFinite(part))
        ? [Math.min(1, Math.max(0, value[0])), Math.min(1, Math.max(0, value[1]))]
        : undefined;
    case 'choice':
      return typeof value === 'string' && setting.options.includes(value) ? value : undefined;
    case 'text':
      return typeof value === 'string' && value.trim() ? value.trim() : undefined;
    case 'texts': {
      const texts = Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim()) : [];
      return texts.length > 0 ? texts : undefined;
    }
  }
};

/** The request, if it is one: a short text and a control whose settings are each a known kind. */
const requestIn = (body: unknown): UnderstandRequest | undefined => {
  const { text, control, careful } = (body ?? {}) as Partial<UnderstandRequest>;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) return undefined;
  if (typeof control?.label !== 'string' || !Array.isArray(control.settings) || control.settings.length > MAX_SETTINGS) return undefined;
  const valid = control.settings.every(
    setting =>
      typeof setting?.name === 'string' &&
      typeof setting.description === 'string' &&
      setting.type in FORMS &&
      (setting.type !== 'number' || (typeof setting.min === 'number' && typeof setting.max === 'number' && setting.min <= setting.max)) &&
      (setting.type !== 'choice' || (Array.isArray(setting.options) && setting.options.every(option => typeof option === 'string'))),
  );
  return valid ? { text: text.trim(), control, careful: careful === true } : undefined;
};

/** Calls the text model. Credentials come from the AWS default chain, so no key ships in the app. The client is made once and reused. */
export const createUnderstandService = (region: string) => {
  const client = new BedrockRuntimeClient({ region });
  return {
    /** The settings the request mentions, each checked against its description; what the model got wrong is left out. */
    run: async (request: UnderstandRequest, signal?: AbortSignal) => {
      const response = await client.send(
        new ConverseCommand({
          modelId: request.careful ? CAREFUL_MODEL : TEXT_MODEL,
          messages: [{ role: 'user', content: [{ text: prompt(request) }] }],
          inferenceConfig: { maxTokens: 300, temperature: 0 },
        }),
        { abortSignal: signal },
      );
      const answer = response.output?.message?.content?.map(part => part.text ?? '').join('') ?? '';
      const read = jsonIn(answer);
      const settings: Settings = {};
      if (read && typeof read === 'object' && !Array.isArray(read)) {
        for (const setting of request.control.settings) {
          const value = checked(setting, (read as Record<string, unknown>)[setting.name]);
          if (value !== undefined) settings[setting.name] = value;
        }
      }
      return { settings, usage: { inputTokens: response.usage?.inputTokens ?? 0, outputTokens: response.usage?.outputTokens ?? 0 } };
    },
  };
};

/** Made on the first request, from the server's `AWS_REGION`, and reused after that. */
let understand: ReturnType<typeof createUnderstandService> | undefined;

/**
 * Endpoint handler for `POST /ai/understand`. The body is `{ text, control: { label, settings } }`. Answers `{ settings, usage }`, where
 * `settings` has only what the person mentioned and the model gave in the right form; 400 for a bad request and 502 when Bedrock failed.
 */
export const runUnderstand = async (c: Context) => {
  const request = requestIn(await c.req.json().catch(() => undefined));
  if (!request) {
    return c.json({ error: `The body must be { text, control: { label, settings } }, with text of at most ${MAX_TEXT} characters` }, 400);
  }
  const { AWS_REGION } = env<{ AWS_REGION?: string }>(c);
  understand ??= createUnderstandService(AWS_REGION ?? 'us-east-1');
  try {
    return c.json(await understand.run(request, c.req.raw.signal));
  } catch (error) {
    if (error instanceof ValidationException) return c.json({ error: error.message }, 400);
    console.error('Understanding a request failed', error);
    return c.json({ error: 'The request could not be read' }, 502);
  }
};
