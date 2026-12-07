import { HandlesOverlay } from '@/src/components/editor/handles-overlay';
import { Color } from '@abra/core/color';
import { EllipseHandles, type ImagePreview } from '@alakazam/mobile';
import { useEffect, useRef, useState } from 'react';
import { PixelRatio, Pressable, StyleSheet, Text, View } from 'react-native';
import { useObservable } from 'react-rx';
import { useSliderPreview } from '@/src/hooks/useSliderPreview';
import { computePreviewImagePoint } from '@/src/lib/editor/preview-coordinates';
import { useOwning } from '@/src/lib/native/native-handles';
import { leafControls, sliderValues, type SliderControl } from '@/src/lib/project/edit-sections';
import { blur, FOCUS_POINT, focusPoints, newFocusPoint } from '@/src/lib/project/edit-sections/blur';
import { FOCUS_BLUR_KEY } from '@/src/lib/project/edit-sections/keys';
import { sliderCommitRequested } from '@/src/state/commands';
import { adjustments, adjustments$ } from '@/src/state/edits';
import { previewBox, previewBox$, previewRotationValue, previewScaleValue, previewTranslateValue } from '@/src/state/gestures';
import { currentImage } from '@/src/state/session';
import { useTheme } from '@/src/lib/ui/theme';

const control = leafControls(blur.controls).find(
  (found): found is SliderControl => found.kind === 'slider' && found.key === FOCUS_BLUR_KEY,
)!;

/** The most focus points a photo takes: more than anyone aims at, and it keeps the saved edit small. */
const MOST_POINTS = 12;

/**
 * The focus points of the open focus blur, over the photo, as Photoshop's iris blur has them. A tap on a point selects it, and the selected
 * point shows its oval: drag its middle to move it, its line to resize it, a dot on the edge to stretch and turn it, and an inner dot to say
 * where the blur starts. Dragging the ring round the middle down (more) or up (less) sets how strong the blur around that point is. Points are added and removed with
 * the buttons, not by touching the photo, so a stray tap changes nothing (the last one stays, since a focus blur is focused on something).
 * `view` is the preview the points follow.
 */
export function FocusBlurHandles({ view }: { view: ImagePreview | null }) {
  const edits = useObservable(adjustments$, adjustments.value);
  const box = useObservable(previewBox$, previewBox.value);
  const { colors } = useTheme();
  const onLiveChange = useSliderPreview(control);

  const saved = sliderValues(control, edits[FOCUS_BLUR_KEY]);
  const points = focusPoints(saved);
  const count = points.length / FOCUS_POINT;
  // Which point shows its oval, kept while the handles are made again.
  const selected = useRef(0);
  // Whether the points show on the photo. Hidden, the blur can be seen clearly.
  const [shown, setShown] = useState(true);
  // The handles are made for a number of points, so adding or removing one makes them again.
  const handles = useOwning(
    keep => keep(new EllipseHandles(points, Math.min(selected.current, count - 1), keep(Color.fromHexString(colors.accent)), PixelRatio.get())),
    [count, colors.accent],
  );

  // The callbacks are read through a ref, because the touch responder outlives a render.
  const latest = useRef({ saved, onLiveChange });
  latest.current = { saved, onLiveChange };
  // The saved places can change from somewhere else (undo, a reset). Handles still made for another number of points are left alone.
  useEffect(() => handles?.setShown(shown), [handles, shown]);
  const places = points.join(',');
  useEffect(() => {
    if (handles && handles.points().length === points.length) handles.setPoints(points);
  }, [handles, places]);

  /** The sliders' values with these points after them. */
  const withPoints = (next: number[]) => [...latest.current.saved.slice(0, 2), ...next];
  const commit = (next: number[]) => sliderCommitRequested.next({ control, value: withPoints(next) });

  /** Adds a point in the middle of what is on screen, moved aside while another point is there, and selects it. */
  const add = () => {
    const image = currentImage.value;
    const box = previewBox.value;
    if (!image || !box) return;
    const size = { width: image.width(), height: image.height() };
    const shown = { box, scale: previewScaleValue.value, translate: previewTranslateValue.value, rotation: previewRotationValue.value };
    const middle = computePreviewImagePoint(size, shown, { x: box.width / 2, y: box.height / 2 });
    let x = middle ? middle.x / size.width : 0.5;
    let y = middle ? middle.y / size.height : 0.5;
    const current = focusPoints(latest.current.saved);
    const taken = () => current.some((value, at) => at % FOCUS_POINT === 0 && Math.hypot(value - x, current[at + 1] - y) < 0.1);
    for (let tries = 0; tries < MOST_POINTS && taken(); tries++) {
      x = (x + 0.17) % 1;
      y = (y + 0.13) % 1;
    }
    selected.current = current.length / FOCUS_POINT;
    setShown(true);
    commit([...current, ...newFocusPoint(x, y)]);
  };

  const remove = () => {
    const current = focusPoints(latest.current.saved);
    const index = handles?.selected() ?? 0;
    selected.current = Math.max(0, index - 1);
    commit(current.filter((_, at) => Math.floor(at / FOCUS_POINT) !== index));
  };

  if (!box || !handles) return null;
  return (
    <>
      <HandlesOverlay
        handles={handles}
        view={view}
        box={box}
        onMove={moved => latest.current.onLiveChange?.(withPoints(moved))}
        onEnd={(next, moved) => {
          selected.current = handles.selected();
          if (moved) commit(next);
        }}
      />
      <View pointerEvents="box-none" style={styles.bar}>
        {count < MOST_POINTS && (
          <Pressable style={styles.button} onPress={add}>
            <Text style={styles.text}>Add point</Text>
          </Pressable>
        )}
        <Pressable style={styles.button} onPress={() => setShown(!shown)}>
          <Text style={styles.text}>{shown ? 'Hide handles' : 'Show handles'}</Text>
        </Pressable>
        {shown && count > 1 && (
          <Pressable style={styles.button} onPress={remove}>
            <Text style={styles.text}>Remove point</Text>
          </Pressable>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // In a corner, where an oval has no handle until it is dragged there.
  bar: { position: 'absolute', top: 8, right: 8, alignItems: 'flex-end', gap: 8 },
  button: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.55)' },
  text: { color: 'white', fontSize: 13 },
});
