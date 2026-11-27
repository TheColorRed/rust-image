import { devDebug, error } from '@/src/lib/log';
import { batch } from '@/src/lib/utils/batch';
import { releasePictures, setShown } from '@/src/lib/editor/editor-pictures';
import { type ProjectRecipe } from '@/src/lib/project/project-store';
import {
  activeSectionKey,
  activeSectionKey$,
  adjustments,
  adjustments$,
  appliedActions,
  appliedActions$,
  historyVersion$,
} from '@/src/state/edits';
import { analysisVersion$ } from '@/src/state/analysis';
import { previewBox, previewBox$ } from '@/src/state/gestures';
import { currentImage, editBaseImage, replayHidden, sessionPhase$, setBusy } from '@/src/state/session';
import { AbraImage } from '@alakazam/mobile';
import { combineLatest, Observable, type Subscription } from 'rxjs';
import { debounceTime, distinctUntilChanged, filter, startWith, switchMap, tap } from 'rxjs/operators';
import { replaceHandle } from '@/src/lib/native/native-handles';
import { isStackDeferred, renderRecipe } from '@/src/lib/editor/editor-steps';
import { clearRenderCache, renderCachedStack } from '@/src/lib/editor/editor-render-cache';
import {
  cancelThumbnailBuild,
  preloadsFor,
  releaseSectionPreloads,
  scheduleSectionThumbnails,
  watchFocusedControl,
} from '@/src/lib/editor/editor-section-thumbnails';

// #region: The full-size picture, which is not shown

/**
 * What the full-size picture (`currentImage`) was made from: the photo it started on and the edit it carries out. `null` means it is not
 * known to be the result of anything (no session, or it was never made), so it counts as out of date. That is all there is to "out of
 * date": the picture is current exactly when it was made from the base and the edit there are now, so there is no separate flag that
 * could say otherwise.
 */
let fullSizeMadeFrom: { base: AbraImage | null; recipe: ProjectRecipe; signature?: string } | null = null;

/** Whether the full-size picture was made from `base` and `recipe`. The edit is only written out as text to compare when it is not the very same one. */
const isFullSizeCurrent = (base: AbraImage | null, recipe: ProjectRecipe) => {
  const made = fullSizeMadeFrom;
  if (!made || made.base !== base) return false;
  // An edit is always replaced by a new one, never changed in place, so the same objects are the same edit.
  if (made.recipe.adjustments === recipe.adjustments && made.recipe.appliedActions === recipe.appliedActions) return true;
  made.signature ??= JSON.stringify(made.recipe);
  return made.signature === JSON.stringify(recipe);
};

/** Marks the already-saved full-size image as the result of this recipe when a project opens. */
export function markCurrentImageRecipe(recipe: ProjectRecipe, base = editBaseImage.value) {
  fullSizeMadeFrom = { base, recipe };
}

/**
 * Makes the edit on the full-size photo. It is not shown: it is `currentImage`, for what needs every pixel. It takes seconds on
 * a large photo and holds the JavaScript thread while it does, so it is only made when something asks for it
 * (`flushFullReplay`), never behind the user's back while they edit.
 */
function runFullReplay() {
  const base = editBaseImage.value;
  if (!base) return;
  const started = Date.now();
  const recipe: ProjectRecipe = { adjustments: adjustments.value, appliedActions: appliedActions.value };
  const next = renderRecipe(base, recipe);
  replaceHandle(currentImage, next);
  fullSizeMadeFrom = { base, recipe };
  devDebug('edit', 'full-size replay ms (not shown):', Date.now() - started);
}

/**
 * Makes the full-size edit now if the one there is out of date. Whatever needs the full-size photo, such as saving or the
 * blemish tool, calls this first, so it works on the photo as it is edited now and not on the one before the last change.
 */
export function flushFullReplay() {
  const recipe: ProjectRecipe = { adjustments: adjustments.value, appliedActions: appliedActions.value };
  // The editor can become ready before its first preview replay has populated `currentImage`.
  // Pixel tools (blemish and object removal) may be used during that gap, so make sure they have
  // a full-size image for the current recipe instead of silently doing nothing or using a stale one.
  if (!currentImage.value || !isFullSizeCurrent(editBaseImage.value, recipe)) runFullReplay();
}

/** Lets go of every screen-size picture and forgets what the full-size edit was made from, when the session ends. */
export function releaseShownImages() {
  fullSizeMadeFrom = null;
  clearRenderCache();
  releaseSectionPreloads();
  releasePictures();
}

// #endregion

/** Gap between an edit and its replay, so the tap's immediate UI feedback can be drawn first. */
const REPLAY_DELAY_MS = 60;

// The preview box eases between heights over 240 ms when the editor panel changes size. Replaying
// the whole edit stack on every animation frame turns that one layout change into a burst of
// synchronous native renders, starving presses and slider work on the JS thread.
const PREVIEW_BOX_TWEEN_MS = 240;

const REPLAY_BOX_SETTLE_MS = PREVIEW_BOX_TWEEN_MS + 40;

function replay() {
  // Re-check: on Fast Refresh this can fire after the session was disposed and its images destroyed.
  const base = editBaseImage.value;
  replayHidden.next(false);
  if (!base) {
    setBusy('replay', false);
    return;
  }

  try {
    // A new photo makes what was preloaded from the old one again, when its control is next used. This comes before anything is
    // drawn, so the edits drawn now (and the thumbnails after them) share what is made for the new photo and do not lose it.
    preloadsFor(base);

    const started = Date.now();
    // When every control only makes the photo remember effects, the edit is made on the full-size photo, which costs nothing and
    // is what is drawn and saved. Otherwise it is made on a screen-size copy first, and on the full-size photo a moment later.
    const deferred = isStackDeferred();
    const recipe: ProjectRecipe = { adjustments: adjustments.value, appliedActions: appliedActions.value };
    const hasRecipe = Object.keys(recipe.adjustments).length > 0 || recipe.appliedActions.length > 0;
    if (isFullSizeCurrent(base, recipe) && (!hasRecipe || currentImage.value)) {
      // A reopened project's full-size result is already current. Draw from the restored screen cache and leave its saved
      // pixels alone; loading a project must not run its controls again just to recreate the image already on disk.
      const next = renderCachedStack(base, false);
      setShown(next);
      devDebug('preview', 'restored saved render cache without running controls');
    } else {
      const next = renderCachedStack(base, deferred);
      // Keeps a held before/after preview correct even if an edit finishes replaying with a finger down.
      setShown(next);
      // A full-size picture made earlier is out of date now, because it was made from another edit; it is made again when something asks.
      if (deferred) {
        replaceHandle(currentImage, next.clone() as AbraImage);
        fullSizeMadeFrom = { base, recipe };
      }
      devDebug('preview', ` ${deferred ? 'full-size deferred' : 'screen-size'} replay ms:`, Date.now() - started);
    }

    // Let React mount the main preview before starting thumbnail work.
    scheduleSectionThumbnails(base);
  } catch (cause) {
    error('edit', 'preview replay failed:', cause);
  } finally {
    // A failed native or tool render must not leave the editor permanently busy; keep the last preview interactive.
    setBusy('replay', false);
  }
}

/**
 * Replays the whole edit stack onto a fresh copy of the edit base whenever it, the active section
 * (whose thumbnails, if any, must reflect the latest image) or the preview size changes. Every
 * change replays from scratch, so moving a slider back to 0 truly removes its effect.
 *
 * Full-resolution replay is deferred so immediate feedback can paint. Thumbnail work starts in a
 * separate timer after the main preview's update; async native results publish progressively.
 */
export function startReplay(): Subscription {
  // Keep the current box for the first replay, then only publish it after its height tween settles.
  // Other replay inputs (especially committed edits) still trigger immediately.
  const settledPreviewBox$ = previewBox$.pipe(debounceTime(REPLAY_BOX_SETTLE_MS), startWith(previewBox.value));
  const subscription = combineLatest([
    sessionPhase$,
    adjustments$,
    appliedActions$,
    activeSectionKey$,
    settledPreviewBox$,
    analysisVersion$,
    historyVersion$,
  ])
    .pipe(
      distinctUntilChanged(
        (a, b) =>
          a[0].kind === b[0].kind &&
          a[1] === b[1] &&
          a[2] === b[2] &&
          a[3] === b[3] &&
          a[4]?.width === b[4]?.width &&
          a[4]?.height === b[4]?.height &&
          a[5] === b[5] &&
          a[6] === b[6],
      ),
      filter(([phase, , , , box]) => phase.kind === 'ready' && !!box && !!editBaseImage.value),
      tap(() => {
        // The screen cache remains reusable through preview-box animations and mask discovery. A control change
        // updates the affected suffix by signature; section/layout changes only refresh their thumbnails.
        cancelThumbnailBuild();
        devDebug('replay', 'change received', activeSectionKey.value);
        setBusy('replay', !replayHidden.value);
      }),
      switchMap(
        () =>
          new Observable<void>(subscriber => {
            // React commits the tap's own UI (selection outline, busy indicator) within a frame, but
            // the native side still needs a moment to draw it before the replay blocks the JS thread
            // on synchronous native work. Back-to-back animation frames fire too close together to
            // leave that gap, so wait a frame and then a short real delay.
            let timer: ReturnType<typeof setTimeout> | undefined;
            const frame = requestAnimationFrame(() => {
              timer = setTimeout(() => {
                batch(replay);
                subscriber.complete();
              }, REPLAY_DELAY_MS);
            });
            return () => {
              cancelAnimationFrame(frame);
              clearTimeout(timer);
            };
          }),
      ),
    )
    .subscribe();
  subscription.add(watchFocusedControl());
  subscription.add(cancelThumbnailBuild);
  return subscription;
}
