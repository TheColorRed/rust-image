import { restorePreviewRequested, showCheckpointRequested } from '@/src/state/commands';
import { previewOrigin, previewPressed } from '@/src/state/gestures';
import { useCallback, useEffect, useRef, type ElementRef, type RefObject } from 'react';
import type { GestureResponderEvent, Pressable } from 'react-native';

const CHECKPOINT_HOLD_MS = 250;
/** How far (screen dp) a finger may drift and still count as holding still. */
const HOLD_MOVE_TOLERANCE = 8;

/**
 * Where a touch on the photo is in a hold. It is always one of these:
 *
 * - `idle`: no hold is under way, either because no finger is down or because the finger moved, so it is a pan, a drag or a drawing.
 * - `waiting`: a finger went down at `start` and has not moved, and `timer` shows the before/after preview when it has stayed long enough.
 * - `showing`: the before/after preview is on screen, and the finger is still where it went down (`start`) or near it.
 * - `ended`: a hold that was showing was taken down, by the finger lifting or moving, so the lift that follows is not a tap on the photo.
 *
 * A finger going down starts `waiting` from any of them (a preview still showing is taken down first). Moving past the tolerance, or lifting,
 * takes `waiting` to `idle` and `showing` to `ended`, and leaves the others as they are.
 */
type Hold =
  | { kind: 'idle' }
  | { kind: 'waiting'; start: { x: number; y: number }; timer: ReturnType<typeof setTimeout> }
  | { kind: 'showing'; start: { x: number; y: number } }
  | { kind: 'ended' };

/**
 * Press handlers for the photo: holding a finger still shows the before/after preview until it lifts or moves, and a quick
 * press is a tap on the photo.
 */
export function usePreviewHold(touchTarget: RefObject<ElementRef<typeof Pressable> | null>) {
  const hold = useRef<Hold>({ kind: 'idle' });

  // Leaves `waiting` (so its timer never fires) and takes down a before/after preview that is showing.
  const stopHold = useCallback(() => {
    const was = hold.current;
    if (was.kind === 'waiting') {
      clearTimeout(was.timer);
      hold.current = { kind: 'idle' };
    } else if (was.kind === 'showing') {
      hold.current = { kind: 'ended' };
      restorePreviewRequested.next();
    }
  }, []);

  const onPressIn = useCallback(
    (event: GestureResponderEvent) => {
      // Re-measure on every touch-down: a layout-time measurement can be stale (screen transition,
      // insets settling), which showed up as the zoom drifting vertically.
      touchTarget.current?.measureInWindow((left, top) => previewOrigin.next({ x: left, y: top }));
      // A hold that was left showing (a release that never came) is taken down before the new one starts.
      stopHold();
      const start = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
      const timer = setTimeout(() => {
        hold.current = { kind: 'showing', start };
        showCheckpointRequested.next();
      }, CHECKPOINT_HOLD_MS);
      hold.current = { kind: 'waiting', start, timer };
    },
    [touchTarget, stopHold],
  );

  // A finger that moves is drawing, panning or dragging, not holding: the before/after preview is only for a finger that stays put,
  // so moving ends a hold that has not shown yet, and takes down one that has.
  const onTouchMove = useCallback(
    (event: GestureResponderEvent) => {
      const was = hold.current;
      if (was.kind !== 'waiting' && was.kind !== 'showing') return;
      if (Math.hypot(event.nativeEvent.pageX - was.start.x, event.nativeEvent.pageY - was.start.y) <= HOLD_MOVE_TOLERANCE) return;
      stopHold();
    },
    [stopHold],
  );

  const onPressOut = useCallback(() => stopHold(), [stopHold]);

  const onPress = useCallback(
    (event: GestureResponderEvent) => {
      if (hold.current.kind === 'ended') return;
      const { pageX, pageY } = event.nativeEvent;
      // locationX/Y can be relative to the transformed photo or outline child that was hit.
      touchTarget.current?.measureInWindow((left, top) => {
        previewPressed.next({ x: pageX - left, y: pageY - top, pageX, pageY });
      });
    },
    [touchTarget],
  );

  // Leaving the screen takes down a preview that is still showing.
  useEffect(() => () => stopHold(), [stopHold]);

  return { onPressIn, onPressOut, onTouchMove, onPress };
}
