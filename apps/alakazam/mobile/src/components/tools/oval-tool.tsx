import { HandlesOverlay } from '@/src/components/editor/handles-overlay';
import { Color } from '@abra/core/color';
import { EllipseHandles, type ImagePreview } from '@alakazam/mobile';
import { useEffect, useRef, useState } from 'react';
import { PixelRatio, Pressable, StyleSheet, Text, View } from 'react-native';
import { useObservable } from 'react-rx';
import { miniatureBand } from '@/src/effects/miniature';
import { vignetteOval } from '@/src/effects/vignette';
import { useSliderPreview } from '@/src/hooks/useSliderPreview';
import { useOwning } from '@/src/lib/native/native-handles';
import { leafControls, sliderValues, type SliderControl } from '@/src/lib/project/edit-sections';
import { effects } from '@/src/lib/project/edit-sections/effects';
import { MINIATURE_KEY, VIGNETTE_KEY } from '@/src/lib/project/edit-sections/keys';
import { sliderCommitRequested } from '@/src/state/commands';
import { adjustments, adjustments$ } from '@/src/state/edits';
import { previewBox, previewBox$ } from '@/src/state/gestures';
import { currentImage } from '@/src/state/session';
import { useTheme } from '@/src/lib/ui/theme';

const controlOf = (key: string) =>
  leafControls(effects.controls).find((found): found is SliderControl => found.kind === 'slider' && found.key === key)!;
const vignetteControl = controlOf(VIGNETTE_KEY);
const miniatureControl = controlOf(MINIATURE_KEY);

/** The oval of the open vignette, over the photo. Its inner dot says where the dark starts and its ring sets the strength. */
export function VignetteHandles({ view }: { view: ImagePreview | null }) {
  /** The strength the ring is at, with the oval after it. */
  const withOval = (next: number[]) => [Math.round(next[6] * 100), ...next];
  return <OvalHandles view={view} control={vignetteControl} ovalOf={vignetteOval} valuesOf={withOval} />;
}

/**
 * The sharp band of the open miniature look: solid lines round what stays sharp, dashed lines where the blur is full, and a ring that
 * sets the blur.
 */
export function MiniatureHandles({ view }: { view: ImagePreview | null }) {
  /** The blur the ring is at, the other sliders as they were, then the band. */
  const withBand = (next: number[], saved: number[]) => [Math.round(next[6] * 100), ...saved.slice(1, 4), ...next.slice(0, 6)];
  return <OvalHandles view={view} control={miniatureControl} ovalOf={miniatureBand} valuesOf={withBand} band />;
}

/**
 * The oval of an open control, over the photo, or with `band` its band (see `EllipseHandles.band`). For an oval: drag its middle to move it, its line to resize it, a dot on the edge to stretch and turn
 * it, and its inner dot. Dragging the ring round the middle down (more) or up (less) sets the strength, the same value as the first
 * slider below. `ovalOf` reads the oval from the saved values and `valuesOf` puts a moved one back into them. `view` is the preview the
 * oval follows.
 */
function OvalHandles({
  view,
  control,
  ovalOf,
  valuesOf,
  band = false,
}: {
  view: ImagePreview | null;
  control: SliderControl;
  ovalOf: (values: readonly number[], width: number, height: number) => number[];
  valuesOf: (oval: number[], saved: number[]) => number[];
  band?: boolean;
}) {
  const edits = useObservable(adjustments$, adjustments.value);
  const box = useObservable(previewBox$, previewBox.value);
  const { colors } = useTheme();
  const onLiveChange = useSliderPreview(control);
  // Whether the oval shows on the photo. Hidden, the effect can be seen clearly.
  const [shown, setShown] = useState(true);

  const saved = sliderValues(control, edits[control.key]);
  const image = currentImage.value;
  const oval = ovalOf(saved, image?.width() ?? 1, image?.height() ?? 1);
  const handles = useOwning(
    keep => {
      const accent = keep(Color.fromHexString(colors.accent));
      return keep(band ? (EllipseHandles.band(oval, accent, PixelRatio.get()) as EllipseHandles) : new EllipseHandles(oval, 0, accent, PixelRatio.get()));
    },
    [colors.accent, band],
  );

  // The callbacks are read through a ref, because the touch responder outlives a render.
  const latest = useRef({ saved, onLiveChange });
  latest.current = { saved, onLiveChange };
  useEffect(() => handles?.setShown(shown), [handles, shown]);
  // The saved place can change from somewhere else (undo, a reset).
  const place = oval.join(',');
  useEffect(() => handles?.setPoints(oval), [handles, place]);

  /** Puts the band at `turn` radians and saves it, keeping its place and widths. */
  const turnTo = (turn: number) =>
    sliderCommitRequested.next({ control, value: valuesOf(oval.map((value, at) => (at === 4 ? turn : value)), saved) });

  if (!box || !handles) return null;
  return (
    <>
      <HandlesOverlay
        handles={handles}
        view={view}
        box={box}
        onMove={moved => latest.current.onLiveChange?.(valuesOf(moved, latest.current.saved))}
        onEnd={(next, moved) => {
          if (moved) sliderCommitRequested.next({ control, value: valuesOf(next, latest.current.saved) });
        }}
      />
      <View pointerEvents="box-none" style={styles.bar}>
        {band && (
          <>
            <Pressable style={styles.button} onPress={() => turnTo(0)}>
              <Text style={styles.text}>Level</Text>
            </Pressable>
            <Pressable style={styles.button} onPress={() => turnTo(Math.PI / 2)}>
              <Text style={styles.text}>Upright</Text>
            </Pressable>
          </>
        )}
        <Pressable style={styles.button} onPress={() => setShown(!shown)}>
          <Text style={styles.text}>{shown ? 'Hide handles' : 'Show handles'}</Text>
        </Pressable>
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
