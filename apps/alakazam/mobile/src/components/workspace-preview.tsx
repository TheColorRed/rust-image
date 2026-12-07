import { previewViewport, usePreviewCamera } from '@/src/hooks/usePreviewCamera';
import { useOwning } from '@/src/lib/native/native-handles';
import {
  ensurePreviewPanResponder,
  previewBox,
  previewMoving,
  previewOrigin,
  previewPanResponder$,
  previewPressed,
  previewRotationValue,
  previewScaleValue,
  previewTranslateValue,
  resetPreviewTransform,
  startPreviewGestures,
  trackPreviewTransform,
} from '@/src/state/gestures';
import { pluginPinch, pluginTakesPinch } from '@/src/state/plugin-touch';
import { useObservable } from 'react-rx';
import { CircleToZoomOverlay } from '@/src/components/editor/view-controls';
import { editorGizmos } from '@/src/state/gizmos';
import { previewCircleMode$ } from '@/src/state/gestures';
import { actionTrace } from '@/src/lib/plugins/action-trace';
import { pluginEditorBuilding, pluginEditorCanvas, pluginEditorRedraw$, pluginEditorSettled } from '@/src/state/plugin-editor';
import type { CanvasLike } from '@abra/core/canvas';
import { Gizmos, ImagePreview } from '@alakazam/mobile';
import { VesselView } from '@vessel/react-native';
import { useEffect, useRef, useState, type ElementRef } from 'react';
import { StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { auditTime } from 'rxjs';
import { warn } from '@/src/lib/log';

/** The most frames waited for the preview to draw what it was given before it is called drawn anyway (a change that shows nothing new). */
const SETTLE_FRAMES = 600;
/** Which wait for a drawn frame is the newest. */
let settling = 0;

/** Says the preview is not settled until `preview` has drawn a frame after now (and the plugin is done making its canvas), then that it is. The
 * returned function gives the wait up. */
const settleOn = (preview: ImagePreview) => {
  const mine = ++settling;
  pluginEditorSettled.next(false);
  let baseline = 0;
  try {
    baseline = Number(preview.framesDrawn());
  } catch {
    pluginEditorSettled.next(true);
    return () => {};
  }
  let waited = 0;
  const check = () => {
    if (mine !== settling) return;
    try {
      if ((!pluginEditorBuilding.value && Number(preview.framesDrawn()) > baseline) || ++waited > SETTLE_FRAMES) {
        pluginEditorSettled.next(true);
        return;
      }
    } catch {
      pluginEditorSettled.next(true);
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
  return () => {
    if (mine === settling) pluginEditorSettled.next(true);
  };
};

type Open = { preview: ImagePreview; canvas: CanvasLike; size: { width: number; height: number } };

/** How far a finger may move, in pixels, and how long it may stay down, for a touch to still be a tap. */
const TAP_MOVE = 10;
const TAP_MS = 400;

/**
 * Shows the canvas a plugin's `previewCanvas` returned, contained in the space it is given, the way the editor shows a photo. The
 * canvas is shared, not copied: the Vessel engine composes it on its own thread whenever it has changed, so a plugin that changes its
 * layers (a slider) and says so through `pluginEditorRedraw` draws nothing on the JS thread. The plugin owns the canvas and this
 * only looks at it.
 */
export function WorkspacePreview({ canvas }: { canvas: CanvasLike | null }) {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const alive = useRef<Open | null>(null);
  const baseViewRef = useRef<ImagePreview | null>(null);
  const areaRef = useRef<ElementRef<typeof View> | null>(null);
  const shown = useRef(canvas);
  shown.current = canvas;
  /** The size the canvas has now, when it changed in place after it was opened. It belongs to the canvas it was read from. */
  const [resized, setResized] = useState<{ canvas: CanvasLike; width: number; height: number } | null>(null);
  const panResponder = useObservable(previewPanResponder$, null);
  const circling = useObservable(previewCircleMode$, false);
  // The loop "Circle to zoom" draws, made once and shared with the controls (see `state/gizmos.ts`).
  const gizmos = useOwning(keep => keep(new Gizmos()), []);
  useEffect(() => {
    editorGizmos.next(gizmos);
    return () => editorGizmos.next(null);
  }, [gizmos]);

  const open = useOwning(
    keep => {
      const current = shown.current;
      if (!current || !box) return null;
      // The canvas on show is the newest one the plugin returned. A plugin that returns a new canvas frees the old one first, so for a
      // moment the box can change while this still holds the freed one; the new canvas arrives next and opens then.
      if (current !== pluginEditorCanvas.value) return null;
      try {
        const size = { width: current.width(), height: current.height() };
        const preview = keep(ImagePreview.fromCanvas(current)) as ImagePreview;
        // A new view shows the whole canvas stretched to the box until it is given the camera, so it is given it now, with the turn, before it
        // is drawn, and a new canvas does not flash at the size of the screen and then settle.
        preview.setViewport(...previewViewport(size, box, previewScaleValue.value, previewTranslateValue.value));
        preview.setRotation(previewRotationValue.value);
        return { preview, canvas: current, size };
      } catch (failure) {
        warn('preview', 'The preview canvas was freed before it could be shown:', failure);
        return null;
      }
    },
    [canvas, box?.width, box?.height],
    alive,
  );
  baseViewRef.current = open?.preview ?? null;
  // A new view of a new canvas: the first frame it draws is where the change that made it shows up.
  useEffect(() => {
    if (!open) return;
    actionTrace.expectFrame(open.preview, () => pluginEditorBuilding.value);
    return settleOn(open.preview);
  }, [open]);

  // The size of the canvas on show, which the camera fits to the box. It is taken when the view is made, so the camera never has the size of
  // the canvas before it for a frame.
  const photo = open ? (resized?.canvas === open.canvas ? resized : open.size) : null;

  // The same pinch, pan and turn as the editor's photo: the gestures move the camera, the camera moves the views' viewport.
  usePreviewCamera({ photo, liveShown: null, box, baseView: open?.preview ?? null, liveView: null, baseViewRef });
  useEffect(() => {
    ensurePreviewPanResponder();
    const tracking = trackPreviewTransform();
    tracking.add(startPreviewGestures());
    return () => {
      tracking.unsubscribe();
      resetPreviewTransform();
      previewMoving.next(false);
    };
  }, []);
  useEffect(() => {
    previewBox.next(box);
    return () => previewBox.next(null);
  }, [box]);

  // Looking again at the canvas: the plugin changed it in place. The canvas can have a new size, so the camera fits it again.
  useEffect(() => {
    const redraws = pluginEditorRedraw$.pipe(auditTime(16)).subscribe(() => {
      const current = alive.current;
      // A plugin that returns a new canvas frees the one before it, and React draws the new one a moment later, so until then the open
      // preview holds a canvas that is gone. The state already has the new one, so it is the state that says whether the open one is
      // still the canvas on show; its size is not asked of a canvas that is not.
      if (!current || !box || current.canvas !== pluginEditorCanvas.value) return;
      const size = { width: current.canvas.width(), height: current.canvas.height() };
      setResized(previous =>
        previous && previous.canvas === current.canvas && previous.width === size.width && previous.height === size.height
          ? previous
          : { canvas: current.canvas, ...size },
      );
      // A change made in place (a slider) shows when the view that is drawn again draws its next frame.
      actionTrace.expectFrame(current.preview, () => pluginEditorBuilding.value);
      settleOn(current.preview);
      current.preview.refresh();
    });
    return () => redraws.unsubscribe();
  }, [box]);

  // A tap on the preview is told to the plugin (`app.events.taps`), as the editor's preview does for its photo: one finger that goes down and
  // comes up without moving much or staying long. A second finger, a pan or a pinch is not a tap.
  const tap = useRef<{ x: number; y: number; time: number } | null>(null);
  // Two fingers are told to the plugin (`app.events.pinches`) while it listens: how far apart they are, how far the line between them has
  // turned and where their middle is, each against where the two fingers went down.
  const pinch = useRef<{ distance: number; angle: number; turned: number; x: number; y: number } | null>(null);
  const tellPinch = (type: 'start' | 'change' | 'end', touches: GestureResponderEvent['nativeEvent']['touches']) => {
    const state = pinch.current;
    if (!state) return;
    const [first, second] = [touches[0], touches[1]];
    const centre = first && second ? { x: (first.pageX + second.pageX) / 2, y: (first.pageY + second.pageY) / 2 } : { x: state.x, y: state.y };
    if (first && second && type === 'change') {
      const angle = Math.atan2(second.pageY - first.pageY, second.pageX - first.pageX);
      const step = angle - state.angle;
      // The turn is added up step by step, so it goes past a half turn instead of jumping back.
      state.turned += Math.atan2(Math.sin(step), Math.cos(step));
      state.angle = angle;
    }
    const distance = first && second ? Math.hypot(second.pageX - first.pageX, second.pageY - first.pageY) : state.distance;
    pluginPinch.next({
      type,
      x: centre.x - previewOrigin.value.x,
      y: centre.y - previewOrigin.value.y,
      scale: distance / state.distance,
      rotation: (state.turned * 180) / Math.PI,
      dx: centre.x - state.x,
      dy: centre.y - state.y,
    });
  };
  const onTouchStart = (event: GestureResponderEvent) => {
    const { touches, pageX, pageY } = event.nativeEvent;
    tap.current = touches.length === 1 ? { x: pageX, y: pageY, time: Date.now() } : null;
    if (touches.length === 2 && pluginTakesPinch(touches)) {
      const [first, second] = touches;
      pinch.current = {
        distance: Math.max(1, Math.hypot(second.pageX - first.pageX, second.pageY - first.pageY)),
        angle: Math.atan2(second.pageY - first.pageY, second.pageX - first.pageX),
        turned: 0,
        x: (first.pageX + second.pageX) / 2,
        y: (first.pageY + second.pageY) / 2,
      };
      tellPinch('start', touches);
    }
  };
  const onTouchMove = (event: GestureResponderEvent) => {
    const { touches, pageX, pageY } = event.nativeEvent;
    const start = tap.current;
    if (start && (touches.length !== 1 || Math.hypot(pageX - start.x, pageY - start.y) > TAP_MOVE)) tap.current = null;
    if (pinch.current) {
      if (touches.length === 2) tellPinch('change', touches);
      else {
        tellPinch('end', touches);
        pinch.current = null;
      }
    }
  };
  const onTouchEnd = (event: GestureResponderEvent) => {
    pluginTakesPinch(event.nativeEvent.touches);
    if (pinch.current && event.nativeEvent.touches.length < 2) {
      tellPinch('end', event.nativeEvent.touches);
      pinch.current = null;
    }
    const start = tap.current;
    tap.current = null;
    if (!start || Date.now() - start.time > TAP_MS) return;
    areaRef.current?.measureInWindow((left, top) => previewPressed.next({ x: start.x - left, y: start.y - top, pageX: start.x, pageY: start.y }));
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    areaRef.current?.measureInWindow((left, top) => previewOrigin.next({ x: left, y: top }));
    setBox(previous => (previous && previous.width === width && previous.height === height ? previous : { width, height }));
  };

  return (
    <View
      ref={areaRef}
      style={styles.area}
      onLayout={onLayout}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      {...(panResponder?.panHandlers ?? {})}
    >
      {open && box && VesselView ? (
        <VesselView source={open.preview} pointerEvents="none" style={{ width: box.width, height: box.height }} />
      ) : null}
      {gizmos && box && VesselView ? (
        <VesselView source={gizmos} pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: box.width, height: box.height }} />
      ) : null}
      {circling ? <CircleToZoomOverlay /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  area: { ...StyleSheet.absoluteFill },
});
