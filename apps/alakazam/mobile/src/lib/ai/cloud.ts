import type { FindResult, ReadSettings, StabilityParams, StabilityResult, StabilityService, TextSetting } from '@alakazam/sdk';
import { ResizeTarget } from '@abra/core/canvas';
import { ImageFormat, type ImageLike } from '@abra/core/image';
import { transform } from '@abra/core/transform';
import { owning } from '@/src/lib/native/native-handles';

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
const FIND_TIMEOUT_MS = 30_000;
const WORDS_TIMEOUT_MS = 10_000;
/** The most pixels sent to the vision model. Smaller, proportionate copies keep requests fast without changing normalized locations. */
const MAX_FIND_PIXELS = 1024 * 1024;

/** POSTs `body` to the API at `path` and gives the JSON it answers, failing with the API's message for a person. */
const post = async <T = Record<string, unknown>>(path: string, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<T> => {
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
    return answer as T;
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) throw new Error('the service took too long to answer');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
};

export const cloud = {
  /** Finds visible objects in `image` and returns normalized locations to translate into its original pixel coordinates. */
  find: async (text: string, image: ImageLike, signal?: AbortSignal): Promise<FindResult> => {
    const scale = Math.min(1, Math.sqrt(MAX_FIND_PIXELS / (image.width() * image.height())));
    const encoded = await owning(async keep => {
      let sent = image;
      if (scale < 1) {
        sent = keep(image.clone());
        const size = { width: Math.max(1, Math.round(image.width() * scale)), height: Math.max(1, Math.round(image.height() * scale)) };
        await keep(keep(transform()).withSize(ResizeTarget.Exact.new(size))).applyAsync(sent);
      }
      return sent.writeBase64Async(ImageFormat.Jpeg, { quality: 92 });
    });
    const answer = await post<FindResult>('/ai/find', { text, image: encoded }, FIND_TIMEOUT_MS, signal);
    const unit = (value: number) => value >= 0 && value <= 1;
    if (
      !Array.isArray(answer) ||
      !answer.every(
        location =>
          typeof location === 'object' &&
          location !== null &&
          Array.isArray(location.center) &&
          location.center.length === 2 &&
          location.center.every(value => typeof value === 'number' && Number.isFinite(value) && unit(value)) &&
          Array.isArray(location.path) &&
          location.path.length >= 3 &&
          location.path.length <= 100 &&
          location.path.every(
            point =>
              Array.isArray(point) &&
              point.length === 2 &&
              point.every(value => typeof value === 'number' && Number.isFinite(value) && unit(value)),
          ),
      )
    ) {
      throw new Error('the service gave invalid locations');
    }
    return answer;
  },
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
