import { BedrockRuntimeClient, InvokeModelCommand, ValidationException } from '@aws-sdk/client-bedrock-runtime';
import type { Context } from 'hono';
import { env } from 'hono/adapter';

/**
 * Stability AI Image Services on Amazon Bedrock, by the name the endpoint takes, mapped to the Bedrock
 * model id. Every service starts from a picture: none makes one from a prompt alone. The ids are `us.`
 * cross-region inference profiles, so the server must run in a US region.
 * Parameters per service: https://docs.aws.amazon.com/bedrock/latest/userguide/stable-image-services.html
 */
export const STABILITY_SERVICES = {
  'creative-upscale': 'us.stability.stable-creative-upscale-v1:0',
  'conservative-upscale': 'us.stability.stable-conservative-upscale-v1:0',
  'fast-upscale': 'us.stability.stable-fast-upscale-v1:0',
  inpaint: 'us.stability.stable-image-inpaint-v1:0',
  outpaint: 'us.stability.stable-outpaint-v1:0',
  'search-and-recolor': 'us.stability.stable-image-search-recolor-v1:0',
  'search-and-replace': 'us.stability.stable-image-search-replace-v1:0',
  erase: 'us.stability.stable-image-erase-object-v1:0',
  'remove-background': 'us.stability.stable-image-remove-background-v1:0',
  'control-sketch': 'us.stability.stable-image-control-sketch-v1:0',
  'control-structure': 'us.stability.stable-image-control-structure-v1:0',
  'style-guide': 'us.stability.stable-image-style-guide-v1:0',
  'style-transfer': 'us.stability.stable-style-transfer-v1:0',
} as const;
export type StabilityService = keyof typeof STABILITY_SERVICES;

export type StabilityOutputFormat = 'png' | 'jpeg' | 'webp';

export type StabilityResult = {
  /** Base64 image data in `outputFormat`. */
  image: string;
  seed: number;
  outputFormat: StabilityOutputFormat;
};

type StabilityResponse = {
  seeds: number[];
  finish_reasons: (string | null)[];
  images: string[];
};

/** Thrown when Bedrock answers but gives no picture (for example the content filter blocked it). */
export class NoPictureError extends Error {}

/**
 * Calls Stability AI Image Services on Amazon Bedrock.
 *
 * Runs on the server only. Credentials come from the AWS default chain (environment, profile or the
 * role the server runs as), so no key ever ships inside the app. The client is made once and reused.
 */
export const createStabilityService = (region: string) => {
  const client = new BedrockRuntimeClient({ region });

  return {
    /**
     * Runs one service. `params` is the request body Bedrock documents for that service (snake_case,
     * pictures as base64); Bedrock checks it. Throws `NoPictureError` if the content filter blocks it.
     */
    run: async (service: StabilityService, params: Record<string, unknown>, signal?: AbortSignal): Promise<StabilityResult> => {
      const response = await client.send(
        new InvokeModelCommand({
          modelId: STABILITY_SERVICES[service],
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify(params),
        }),
        { abortSignal: signal },
      );

      const result = JSON.parse(response.body.transformToString()) as StabilityResponse;
      const reason = result.finish_reasons?.[0];
      if (reason) throw new NoPictureError(`Stability did not return a picture: ${reason}`);
      if (!result.images?.[0]) throw new NoPictureError('Stability returned no picture');
      return {
        image: result.images[0],
        seed: Number(result.seeds[0]),
        outputFormat: (params.output_format as StabilityOutputFormat | undefined) ?? 'png',
      };
    },
  };
};

/** The largest request body (mostly base64 pictures) the endpoint accepts. Lambda refuses anything over 6 MB. */
export const MAX_STABILITY_BODY_BYTES = 6_000_000;

/** Made on the first request, from the server's `AWS_REGION`, and reused after that. */
let stability: ReturnType<typeof createStabilityService> | undefined;

/**
 * Endpoint handler for `POST /ai/stability/:service`. The body is the service's Bedrock parameters.
 * Answers `{ image, seed, outputFormat }`, 404 for an unknown service, 400 for a bad request,
 * 422 when no picture came back (content filter) and 502 when Bedrock failed.
 */
export const runStability = async (c: Context) => {
  const service = c.req.param('service');
  if (!service || !Object.hasOwn(STABILITY_SERVICES, service)) return c.json({ error: `Unknown service: ${service}` }, 404);

  const params = await c.req.json().catch(() => undefined);
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return c.json({ error: 'The body must be a JSON object' }, 400);

  const { AWS_REGION } = env<{ AWS_REGION?: string }>(c);
  stability ??= createStabilityService(AWS_REGION ?? 'us-east-1');

  try {
    return c.json(await stability.run(service as StabilityService, params, c.req.raw.signal));
  } catch (error) {
    if (error instanceof NoPictureError) return c.json({ error: error.message }, 422);
    if (error instanceof ValidationException) return c.json({ error: error.message }, 400);
    console.error(`Stability ${service} failed`, error);
    return c.json({ error: 'The picture could not be made' }, 502);
  }
};
