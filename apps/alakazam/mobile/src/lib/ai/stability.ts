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

/**
 * Edits pictures with Stability AI Image Services through the Alakazam API (`apps/alakazam/website/api`).
 *
 * The API holds the AWS access and calls Bedrock, so the app carries no AWS keys or SDK, and limits and
 * checks are changed on the server without shipping a new app. `apiUrl` is the API's base address.
 *
 * The call is a network request, so it never blocks the JavaScript thread on pixel work. Encoding the
 * input pictures and decoding the returned base64 belong in Rust.
 */
export const createStabilityService = (apiUrl: string) => ({
  /** Runs one service. Throws with the API's message if it could not make a picture. */
  run: async <S extends StabilityService>(service: S, params: StabilityParams[S], signal?: AbortSignal): Promise<StabilityResult> => {
    const response = await fetch(`${apiUrl.replace(/\/+$/, '')}/ai/stability/${service}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal,
    });
    const body = await response.json().catch(() => undefined);
    if (!response.ok) throw new Error(body?.error ?? `Stability ${service} failed (${response.status})`);
    return body as StabilityResult;
  },
});
