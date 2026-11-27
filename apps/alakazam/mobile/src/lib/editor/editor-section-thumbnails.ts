import { type Subscription } from 'rxjs';
import { devDebug, error, warn } from '@/src/lib/log';
import { batch } from '@/src/lib/utils/batch';
import { findSection, controlsWith, leafControls, sliderValues, thumbnailControls, type EditSection, type PickerControl, type SliderControl } from '@/src/lib/project/edit-sections';
import { shrunkOf } from '@/src/lib/editor/editor-pictures';
import { clearPreloads, preloadFor, releasePreloads } from '@/src/lib/editor/editor-preloads';
import { buildControlThumbnails, thumbnailPixels } from '@/src/lib/editor/editor-thumbnails';
import { activeSectionKey, adjustments, appliedActions, focusedControlKey, focusedControlKey$ } from '@/src/state/edits';
import { controlThumbnails } from '@/src/state/preview';
import { editBaseImage } from '@/src/state/session';
import { AbraImage, type ThumbnailPreview } from '@alakazam/mobile';
import { release } from '@/src/lib/native/native-handles';
import { appliedSteps, findAction, runSteps } from '@/src/lib/editor/editor-steps';
import { imageId } from '@/src/lib/editor/editor-render-cache';

// The pictures of the open section's controls, and what the focused control preloads.

let cachedThumbnailKey = '';

/** The edit base the preloaded images were made from. */
let preloadedBase: AbraImage | null = null;

let preloadTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Makes what the focused control (and the controls worked together with it, such as the tabs of Pop Art) preloads, from the screen-size photo, when it has a `preload` and has not made it for this photo.
 * Only the control in use is preloaded, never the rest of its section: a section can hold a control with a slow AI preload (Pop Art in
 * Special Effects) that a user working with another control never asked for. An edit that is already applied preloads when it is
 * replayed. A slow preload (the face models of Beauty) runs in the background, and the edit is drawn again when it is made.
 */
function preloadSection() {
  const base = editBaseImage.value;
  if (!base) return;
  const focused = focusedControlKey.value;
  const controls = focused
    ? controlsWith(findSection(activeSectionKey.value).controls, focused).filter(control => control.preload)
    : [];
  if (controls.length === 0) return;
  preloadsFor(base);
  const shrunk = shrunkOf('base', base);
  for (const control of controls) preloadFor(control, shrunk, shrunk);
}

let thumbnailBuild: ReturnType<typeof buildControlThumbnails> | undefined;

let thumbnailFrame: number | undefined;

let thumbnailTimer: ReturnType<typeof setTimeout> | undefined;

/** Starts the pictures of the pickers inside a mixed control, by the control's key, for when the control is opened. */
const lazyPickerBuilds = new Map<string, () => void>();

/** The picker builds that have started, so a change of the edit stops them like the rest. */
const openedPickerBuilds: ReturnType<typeof buildControlThumbnails>[] = [];

export function cancelThumbnailBuild() {
  lazyPickerBuilds.clear();
  openedPickerBuilds.splice(0).forEach(each => each.cancel());
  if (thumbnailFrame !== undefined) cancelAnimationFrame(thumbnailFrame);
  if (thumbnailTimer !== undefined) clearTimeout(thumbnailTimer);
  thumbnailFrame = undefined;
  thumbnailTimer = undefined;
  thumbnailBuild?.cancel();
  thumbnailBuild = undefined;
}

function replaceThumbnails(thumbnails: Record<string, ThumbnailPreview>) {
  const previous = controlThumbnails.value;
  controlThumbnails.next(thumbnails);
  const retired = Object.entries(previous).filter(([key, thumbnail]) => thumbnails[key] !== thumbnail);
  if (retired.length === 0) return;
  // Let React render the new set before freeing previews held by the old render. Use a timer rather than requestAnimationFrame:
  // teardown can stop drawing frames, which would otherwise keep every retired thumbnail alive indefinitely.
  setTimeout(() => {
    for (const [, thumbnail] of retired) release(thumbnail);
  }, 0);
}

/** Clears the published sources before releasing them, including the replay cache on session teardown. */
export function clearControlThumbnails() {
  cancelThumbnailBuild();
  cachedThumbnailKey = '';
  replaceThumbnails({});
}

/**
 * Thumbnails for `section`'s controls. Controls in an exclusive group (e.g. colorizations) preview
 * against the image *without* that group applied, so picking one doesn't change the others' previews;
 * everything else previews against the current image. Reused as-is while their inputs are unchanged.
 */
function sectionThumbnails(section: EditSection, base: AbraImage) {
  if (!section.previewThumbnails) {
    cachedThumbnailKey = '';
    replaceThumbnails({});
    return;
  }
  const groups = new Set<string>();
  for (const control of section.controls) if (control.kind === 'action' && control.group) groups.add(control.group);
  const applied = appliedActions.value;
  const inGroup = applied.filter(key => groups.has(findAction(key)?.control.group ?? ''));
  const key = JSON.stringify([
    section.key,
    imageId(base),
    applied.filter(k => !inGroup.includes(k)),
    adjustments.value,
  ]);
  if (key === cachedThumbnailKey) return;
  cachedThumbnailKey = '';

  // The edit is replayed on the cached thumbnail-size copy of the photo, so nothing here shrinks a picture again.
  // It is made from the screen-size copy, not the full-size photo, so a large photo costs no more to shrink than a small one.
  const started = Date.now();
  const source = shrunkOf('thumbnail', shrunkOf('base', base), thumbnailPixels()).clone() as AbraImage;
  try {
    runSteps(source, appliedSteps({ excludeGroups: inGroup.length ? groups : undefined }), base);
    devDebug('thumbnails', 'small-size replay ms:', Date.now() - started);
    const previous = Object.fromEntries(
      section.controls.flatMap(control => {
        const preview = controlThumbnails.value[control.key];
        return preview ? [[control.key, preview]] : [];
      }),
    );
    replaceThumbnails(previous);
    const publish = (controlKey: string, preview: ThumbnailPreview) => {
      batch(() => replaceThumbnails({ ...controlThumbnails.value, [controlKey]: preview }));
    };
    const build = buildControlThumbnails(source, section, previous, publish, { full: base });
    // The pictures of a picker inside a mixed control show the effect with and without a part, so each starts from the edit without
    // the sliders the picker saves to, or the effect would be drawn twice.
    // They are only seen once the control is open, so they are made then (see `lazyPickerBuilds`) and not slowing the cards of the row.
    const builds = [build];
    for (const control of thumbnailControls(section.controls)) {
      if (control.kind !== 'mixed') continue;
      const pickers = leafControls(control.controls).filter(
        (inner): inner is PickerControl => inner.kind === 'picker' && !!inner.commitTo,
      );
      if (pickers.length === 0) continue;
      let started = false;
      const start = () => {
        if (started) return;
        started = true;
        for (const sliderKey of new Set(pickers.map(picker => picker.commitTo!.slider))) {
          const rest = shrunkOf('thumbnail', shrunkOf('base', base), thumbnailPixels()).clone() as AbraImage;
          try {
            runSteps(rest, appliedSteps({ slider: { key: sliderKey } }), base);
          } catch (error) {
            release(rest);
            throw error;
          }
          const own = { ...section, controls: pickers.filter(picker => picker.commitTo!.slider === sliderKey) };
          const slider = leafControls(section.controls).find(
            (inner): inner is SliderControl => inner.kind === 'slider' && inner.key === sliderKey,
          );
          openedPickerBuilds.push(
            buildControlThumbnails(rest, own, {}, publish, {
              full: base,
              values: slider && sliderValues(slider, adjustments.value[sliderKey]),
              after: build.done,
            }),
          );
        }
      };
      // What is focused when the control is open is one of its sliders, not the mixed control, so any of them starts the build.
      const keys = [
        control.key,
        ...leafControls(control.controls).flatMap(inner => (inner.kind === 'slider' ? [inner.key] : [])),
      ];
      if (keys.includes(focusedControlKey.value ?? '')) start();
      else for (const each of keys) lazyPickerBuilds.set(each, start);
    }
    const all = {
      done: Promise.all(builds.map(each => each.done)).then(results => results.every(Boolean)),
      cancel: () => builds.forEach(each => each.cancel()),
    };
    thumbnailBuild = all;
    void all.done.then(succeeded => {
      if (thumbnailBuild !== all) return;
      thumbnailBuild = undefined;
      cachedThumbnailKey = succeeded ? key : '';
    });
  } catch (error) {
    release(source);
    throw error;
  }
}

/**
 * Says which photo the edit is made from now. A new photo makes what was preloaded from the old one again, when its control is next used.
 * The replay says it before it draws anything, so the edits drawn then (and the pictures after them) share what is made for the new photo.
 */
export function preloadsFor(base: AbraImage) {
  if (preloadedBase && preloadedBase !== base) clearPreloads();
  preloadedBase = base;
}

/** Lets go of everything preloaded, when the session ends. */
export function releaseSectionPreloads() {
  releasePreloads();
  preloadedBase = null;
}

/** Makes the open section's pictures from `base` once React has drawn the main preview, which they wait for. */
export function scheduleSectionThumbnails(base: AbraImage) {
  thumbnailFrame = requestAnimationFrame(() => {
    thumbnailFrame = undefined;
    thumbnailTimer = setTimeout(() => {
      thumbnailTimer = undefined;
      try {
        preloadSection();
        sectionThumbnails(findSection(activeSectionKey.value), base);
      } catch (error) {
        warn('edit', 'preparing thumbnail edit stack threw:', error);
      }
    }, 0);
  });
}

/** Clicking a control preloads it, after a frame so the control's own UI is drawn first, and starts the pictures of its pickers. */
export function watchFocusedControl(): Subscription {
  const subscription = focusedControlKey$.subscribe(key => {
    const start = key ? lazyPickerBuilds.get(key) : undefined;
    if (key) lazyPickerBuilds.delete(key);
    start?.();
    clearTimeout(preloadTimer);
    preloadTimer = setTimeout(preloadSection, 0);
  });
  subscription.add(() => clearTimeout(preloadTimer));
  return subscription;
}
