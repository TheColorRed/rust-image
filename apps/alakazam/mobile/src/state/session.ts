import { AbraImage } from '@alakazam/mobile';
import { BehaviorSubject } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';

// #region: Source and native image session

export const originalImage = new BehaviorSubject<AbraImage | null>(null);
export const originalImage$ = originalImage.asObservable();
export const currentImage = new BehaviorSubject<AbraImage | null>(null);
export const currentImage$ = currentImage.asObservable();
export const editBaseImage = new BehaviorSubject<AbraImage | null>(null);
export const editBaseImage$ = editBaseImage.asObservable();

/** A picture's size in pixels, or `null` when there is no picture or it is empty. */
export type ImageSize = { width: number; height: number };
export const imageSize = (image: AbraImage | null): ImageSize | null =>
  image && image.width() > 0 && image.height() > 0 ? { width: image.width(), height: image.height() } : null;
const sameSize = (a: ImageSize | null, b: ImageSize | null) => a?.width === b?.width && a?.height === b?.height;
/**
 * The sizes of `currentImage` and `editBaseImage`, read when each picture arrives. A component that only needs the size renders with these
 * and never holds the picture: a crop or a retouch frees the old picture as soon as the new one is sent, and a render that ran before React
 * had the new one would call into the freed picture ("Raw pointer value was null").
 */
export const currentImageSize$ = currentImage$.pipe(map(imageSize), distinctUntilChanged(sameSize));
export const editBaseImageSize$ = editBaseImage$.pipe(map(imageSize), distinctUntilChanged(sameSize));
/**
 * The picture this editor session starts from when that is not the original: the project's saved base (a crop or retouch saved in an earlier
 * session). Undo goes back to it. It is null when the session starts from the original, which is already held as `originalImage`.
 */
export const sessionBaseImage = new BehaviorSubject<AbraImage | null>(null);

// #endregion

// #region: Session status

/**
 * Where the editor session is in its life. It is always exactly one of these, so no two of them can be true together:
 *
 * - `closed`: no editor is open. The state after `resetSessionState`, and before the first photo.
 * - `loading`: `openEditorSession` is reading the photo and its saved layers. Nothing may edit, save or replay yet.
 * - `ready`: the photo, the saved layers and the history are loaded, so tools may edit it and the project may be saved.
 * - `failed`: the photo could not be loaded, and `message` says why. The editor shows it and nothing may edit or save.
 * - `discarding`: the project is being reset to new (`resetProjectToNew`), so nothing may save over it or edit it while the editor closes.
 *
 * Moves: `closed` to `loading` when a session opens; `loading` to `ready` or `failed` when the load ends; `ready` to `discarding`
 * when the project is reset; and any of them back to `closed` when the session ends. A load that was cancelled changes nothing.
 */
export type SessionPhase =
  | { kind: 'closed' }
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'failed'; message: string }
  | { kind: 'discarding' };
export const sessionPhase = new BehaviorSubject<SessionPhase>({ kind: 'closed' });
export const sessionPhase$ = sessionPhase.asObservable();
/**
 * What is keeping the editor busy, by reason (`replay`, `red-eye`, `plugin`, `ai-job:<key>`). The editor shows its busy indicator while there is
 * any reason, so one thing ending (a replay that finished) cannot switch off the indicator of another that has not (an AI job still running).
 * Each writer sets and clears only its own reason with `setBusy`. A session that ends clears every reason.
 */
export const busyReasons = new BehaviorSubject<ReadonlySet<string>>(new Set());
export const busy$ = busyReasons.pipe(
  map(reasons => reasons.size > 0),
  distinctUntilChanged(),
);
/** Marks `reason` as keeping the editor busy (`on`) or as done. Does nothing when it already is as asked. */
export function setBusy(reason: string, on: boolean) {
  if (busyReasons.value.has(reason) === on) return;
  const reasons = new Set(busyReasons.value);
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  busyReasons.next(reasons);
}
/**
 * Set when the pending edit is already showing on screen through a live preview, so its replay runs unseen and needs no
 * busy indicator. The replay clears it.
 *
 * Order: set it before the change that starts the replay (`adjustments` or `appliedActions`), in the same function. The replay reads it
 * as soon as that change arrives, so a value set after the change is read by the next edit instead.
 */
export const replayHidden = new BehaviorSubject(false);

// #endregion
