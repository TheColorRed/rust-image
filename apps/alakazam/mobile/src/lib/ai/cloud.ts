import type { ReadSettings, StabilityParams, StabilityResult, StabilityService, TextSetting } from '@alakazam/sdk';

/**
 * AI that runs on the server, through the Alakazam API (`apps/alakazam/website/api`): Stability AI's image services and a small text model
 * that reads a control's settings out of what a person typed, both on Amazon Bedrock. The API holds the AWS access, so the app and its
 * plugins carry no keys, and limits and checks change on the server without a new app. Plugins reach this as `app.cloud`; it is the one
 * place the app talks to the API.
 *
 * Each call is a network request, so it never blocks the JavaScript thread; encoding the pictures sent and decoding the ones that come back
 * belong in Rust (`writeBase64Async`, `Image.readBase64Async`).
 */

/** The Alakazam API. */
const API_URL = 'https://tjoq4e6vml44h2ykvxwgrz6pgm0njbdw.lambda-url.us-east-1.on.aws';

/** How long to wait for an answer before giving up. Making a picture takes several seconds; reading words, about one. */
const PICTURE_TIMEOUT_MS = 90_000;
const WORDS_TIMEOUT_MS = 10_000;

/** POSTs `body` to the API at `path` and gives the JSON it answers, failing with the API's message for a person. */
const post = async (path: string, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> => {
  // React Native has no `AbortSignal.timeout`, so the time limit is a timer that aborts, alongside the caller's own signal.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const stop = () => controller.abort();
  signal?.addEventListener('abort', stop);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const answer = await response.json().catch(() => undefined);
    if (!response.ok || typeof answer !== 'object' || answer === null) {
      throw new Error(typeof answer?.error === 'string' ? answer.error : `the service answered ${response.status}`);
    }
    return answer;
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) throw new Error('the service took too long to answer');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
};

export const cloud = {
  /** Runs one Stability AI image service with its parameters and gives the picture it made (see `app.cloud.stability`). */
  stability: async <S extends StabilityService>(service: S, params: StabilityParams[S], signal?: AbortSignal): Promise<StabilityResult> => {
    const answer = await post(`/ai/stability/${service}`, params, PICTURE_TIMEOUT_MS, signal);
    if (typeof answer.image !== 'string') throw new Error('the service gave no picture');
    return answer as StabilityResult;
  },
  /** Reads a control's settings out of what a person typed (see `app.cloud.understand`). */
  understand: async (
    text: string,
    control: { label: string; settings: readonly TextSetting[] },
    options: { careful?: boolean; signal?: AbortSignal } = {},
  ): Promise<ReadSettings> => {
    const answer = await post('/ai/understand', { text, control, careful: options.careful }, WORDS_TIMEOUT_MS, options.signal);
    if (typeof answer.settings !== 'object' || answer.settings === null) throw new Error('the service read nothing');
    return answer.settings as ReadSettings;
  },
};
