import { error } from '@/src/lib/log';
import { type ActionControl } from '@/src/lib/project/edit-sections';
import { fitted, shrunkOf } from '@/src/lib/editor/editor-pictures';
import { type ProjectRecipe } from '@/src/lib/project/project-store';
import { editBaseImage } from '@/src/state/session';
import { AbraImage } from '@alakazam/mobile';
import { release } from '@/src/lib/native/native-handles';
import { appliedSteps, runSteps, stepsAroundSlider } from '@/src/lib/editor/editor-steps';

// The edit as made on the screen-size photo, kept step by step so a change only makes the steps after it again.

/**
 * The last stack rendered for the live edit, kept so a change only runs the steps from the first one that differs. `snaps[i]` is
 * the picture before step `i`, and `snaps[steps.length]` is the finished picture.
 */
type RenderCache = {
  base: number;
  full: boolean;
  width: number;
  height: number;
  signatures: string[];
  snaps: (AbraImage | undefined)[];
};

let renderCache: Record<string, RenderCache | undefined> = {};

const cacheKey = (full: boolean, variant = 'main') => `${full ? 'full' : 'screen'}:${variant}`;

/** The control a variant renders for: a slider's two variants (`slider:<key>:before` and `:rest`) belong to the same one. */
const ownerOf = (variant: string) => (variant.startsWith('slider:') ? variant.split(':').slice(0, 2).join(':') : variant);

/**
 * Frees the variants that belong to another control than `variant`'s. Only the main stack and the control being worked on keep their
 * steps, as Photoshop keeps one live render and not one per tool used: each variant holds a picture per step, and keeping one for every
 * control touched in a session grew until Android killed the app.
 */
const keepOnlyVariantsOf = (full: boolean, variant: string) => {
  const owner = ownerOf(variant);
  const prefix = `${full ? 'full' : 'screen'}:`;
  for (const key of Object.keys(renderCache)) {
    const other = key.slice(prefix.length);
    if (key.startsWith(prefix) && other !== 'main' && ownerOf(other) !== owner) {
      renderCache[key]?.snaps.forEach(snap => release(snap));
      delete renderCache[key];
    }
  }
};

const clearRenderCacheFor = (full: boolean, variant?: string) => {
  const prefix = `${full ? 'full' : 'screen'}:`;
  const keys = variant ? [cacheKey(full, variant)] : Object.keys(renderCache).filter(key => key.startsWith(prefix));
  for (const key of keys) {
    renderCache[key]?.snaps.forEach(snap => release(snap));
    delete renderCache[key];
  }
};

/** Frees the pictures the rendered stack kept, so the next render starts from the base. */
export function clearRenderCache() {
  clearRenderCacheFor(false);
  clearRenderCacheFor(true);
}

/** Restores the screen-size control snapshots saved with a project, without invoking the control tools. */
export function restoreProjectRenderCache(
  base: AbraImage,
  recipe: ProjectRecipe,
  layers: { signature: string; image: AbraImage }[],
) {
  clearRenderCacheFor(false);
  try {
    const steps = appliedSteps({ recipe });
    if (layers.length !== steps.length || layers.some((layer, index) => layer.signature !== steps[index]?.signature)) {
      throw new Error(`Project layer cache does not match its ${steps.length} saved controls.`);
    }
    const start = shrunkOf('base', base);
    const snaps: (AbraImage | undefined)[] = [start.clone() as AbraImage];
    try {
      for (const layer of layers) snaps.push(fitted(layer.image, start.width(), start.height()));
      renderCache[cacheKey(false)] = {
        base: imageId(base),
        full: false,
        width: start.width(),
        height: start.height(),
        signatures: steps.map(step => step.signature),
        snaps,
      };
    } catch (error) {
      snaps.forEach(release);
      throw error;
    }
  } finally {
    layers.forEach(layer => release(layer.image));
  }
}

/** Writes the currently rendered full-resolution composite after each control to its project layer file. */
export function writeProjectRenderLayers(
  base: AbraImage,
  recipe: ProjectRecipe,
  write: (index: number, signature: string, image: AbraImage) => string,
) {
  const steps = appliedSteps({ recipe });
  const files: { signature: string; file: string }[] = [];
  const image = base.clone() as AbraImage;
  try {
    runSteps(image, steps, base, 0, index => {
      if (index === 0) return;
      const step = steps[index - 1];
      files.push({ signature: step.signature, file: write(index - 1, step.signature, image) });
    });
    return { layers: files, image };
  } catch (error) {
    release(image);
    throw error;
  } finally {
    // A deferred full-size preview may have kept runtime snapshots. Durable copies now live in the project folder.
    clearRenderCacheFor(true);
  }
}

/**
 * Renders the live edit onto a fresh copy of the edit base, as `renderEditStack` does, but reuses what the last render made up to
 * the first step that changed. The caller owns the result.
 */
export function renderCachedStack(base: AbraImage, full: boolean, steps = appliedSteps(), variant = 'main'): AbraImage {
  const start = full ? base : shrunkOf('base', base);
  const signatures = steps.map(step => step.signature);
  const baseId = imageId(base);
  const width = start.width();
  const height = start.height();
  let image: AbraImage;
  let from = 0;
  const key = cacheKey(full, variant);
  if (variant !== 'main') keepOnlyVariantsOf(full, variant);
  const kept = renderCache[key];
  const main = variant === 'main' ? undefined : renderCache[cacheKey(full)];
  if (
    kept &&
    kept.base === baseId &&
    kept.full === full &&
    (!full || (kept.width === width && kept.height === height))
  ) {
    let firstChanged = 0;
    while (
      firstChanged < signatures.length &&
      firstChanged < kept.signatures.length &&
      signatures[firstChanged] === kept.signatures[firstChanged]
    ) {
      firstChanged++;
    }
    if (firstChanged === signatures.length && firstChanged === kept.signatures.length) {
      return kept.snaps[firstChanged]!.clone() as AbraImage;
    }
    from = firstChanged;
    while (!kept.snaps[from]) from--;
    kept.snaps.forEach((snap, index) => {
      if (index > from) {
        release(snap);
        kept.snaps[index] = undefined;
      }
    });
    kept.signatures = signatures;
    image = kept.snaps[from]!.clone() as AbraImage;
  } else if (
    main &&
    main.base === baseId &&
    main.full === full &&
    (!full || (main.width === width && main.height === height))
  ) {
    let prefix = 0;
    while (
      prefix < signatures.length &&
      prefix < main.signatures.length &&
      signatures[prefix] === main.signatures[prefix]
    )
      prefix++;
    clearRenderCacheFor(full, variant);
    const snaps = main.snaps.slice(0, prefix + 1).map(snap => snap?.clone() as AbraImage | undefined);
    renderCache[key] = { base: baseId, full, width: main.width, height: main.height, signatures, snaps };
    from = prefix;
    image = snaps[prefix]!.clone() as AbraImage;
  } else {
    clearRenderCacheFor(full, variant);
    renderCache[key] = { base: baseId, full, width, height, signatures, snaps: [] };
    image = start.clone() as AbraImage;
  }
  const cache = renderCache[key]!;
  try {
    runSteps(image, steps, base, from, (index, state) => {
      if (!cache.snaps[index]) cache.snaps[index] = state.clone() as AbraImage;
    });
  } catch (error) {
    clearRenderCacheFor(full, variant);
    throw error;
  } finally {
    // The cache holds its own snapshots of it, and a native image the garbage collector cannot see the size of must not wait for it.
    release(image);
  }
  return cache.snaps[steps.length]!.clone() as AbraImage;
}

/**
 * The edit stack without one slider, rendered on the CPU: what a drag of that slider starts from, with the slider's effect
 * shown on top by the live preview. With `beforeOnly`, the steps that come after the slider in the stack (such as makeup over
 * the skin) are left out, and `renderStepsAfterSlider` puts them back over what the drag makes. The caller owns the result.
 */
export function renderStackWithoutSlider(
  sliderKey: string,
  { beforeOnly = false, full = false }: { beforeOnly?: boolean; full?: boolean } = {},
): AbraImage | null {
  const base = editBaseImage.value;
  if (!base) return null;
  const steps = beforeOnly ? stepsAroundSlider(sliderKey).before : appliedSteps({ slider: { key: sliderKey } });
  return renderCachedStack(base, full, steps, `slider:${sliderKey}:${beforeOnly ? 'before' : 'rest'}`);
}

/**
 * What a live preview of tapping this action starts from: the edit stack without the action's exclusive group (picking the
 * action replaces the others in it), rendered on the CPU. `null` when nothing else is applied, so the preview goes on the
 * untouched edit base. The caller owns the result.
 */
export function restForAction(control: ActionControl, full = false): (() => AbraImage) | null {
  const base = editBaseImage.value;
  if (!base) return null;
  const groups = control.group ? new Set([control.group]) : undefined;
  if (appliedSteps({ excludeGroups: groups }).filter(step => control.repeatable || step.key !== control.key).length === 0) return null;
  const steps = appliedSteps({ excludeGroups: groups });
  return () => renderCachedStack(base, full, steps, `action:${control.key}`);
}

const imageIds = new WeakMap<object, number>();

let lastImageId = 0;

export const imageId = (image: object) => {
  if (!imageIds.has(image)) imageIds.set(image, ++lastImageId);
  return imageIds.get(image)!;
};
