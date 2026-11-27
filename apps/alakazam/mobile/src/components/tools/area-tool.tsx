import { useEffect, useMemo } from 'react';
import { useObservable } from 'react-rx';
import { combineArea } from '@/src/lib/native/area-mask';
import type { ToolControl } from '@/src/lib/project/edit-sections';
import { currentImage } from '@/src/state/session';
import { AskPanel } from '@/src/components/tools/ask-dialog';
import { useAreaTarget } from '@/src/components/tools/draw-area';
import { useFocusedControl } from '@/src/components/editor/editor-panel-common';
import { areaRings, areas, areas$, setArea, type DrawMode, type DrawnPoint } from '@/src/state/draw-area';
import { setToolMessage } from '@/src/state/tool-messages';

/** The focused control when it is a tool on the `area` panel. */
const useAreaTool = () => {
  const focused = useFocusedControl();
  return focused?.kind === 'tool' && focused.panel === 'area' && focused.area ? (focused as ToolControl & { area: NonNullable<ToolControl['area']> }) : undefined;
};

/** A loop was drawn on the photo for the tool `key`: it starts the circled area over, joins it, or takes part of it back out. */
function circle(key: string, loop: DrawnPoint[], mode: DrawMode) {
  const image = currentImage.value;
  const circled = areaRings(areas.value, key);
  // Taking away from nothing circled would circle the rest of the photo.
  if (!image || (mode === 'subtract' && circled.length === 0)) return;
  setArea(key, combineArea(circled, loop, mode, { width: image.width(), height: image.height() }));
}

/** The controls beneath an `area` tool: what to do, and its button, which is on once something is circled. */
export function AreaControls({ control }: { control: ToolControl }) {
  const drawn = useObservable(areas$, areas.value);
  const panel = control.area;
  if (!panel) return null;
  const circled = areaRings(drawn, control.key).length > 0;
  return <AskPanel control={control} hint={circled ? panel.hint.circled : panel.hint.empty} button={panel.button} ask={panel.ask} enabled={circled} />;
}

/** The controls beneath a `photo` tool, which works on the whole photo. */
export function PhotoControls({ control }: { control: ToolControl }) {
  const panel = control.photo;
  if (!panel) return null;
  return <AskPanel control={control} hint={panel.hint} button={panel.button} ask={panel.ask} enabled />;
}

/**
 * Offers the photo for circling while an `area` tool is open, and forgets what was circled and said when it closes. A `photo` tool's
 * message is forgotten when it closes too.
 */
export function AreaToolController() {
  const focused = useFocusedControl();
  const tool = useAreaTool();
  const key = tool?.key;
  const drawHint = tool?.area.drawHint;
  const target = useMemo(
    () =>
      key && drawHint
        ? {
            key,
            canDraw: true,
            startsDrawing: true,
            hint: drawHint,
            opacity: 0.55,
            minShare: 0.0002,
            onClear: () => setArea(key, []),
            onDrawn: (loop: DrawnPoint[], mode: DrawMode) => circle(key, loop, mode),
          }
        : null,
    [key, drawHint],
  );
  useAreaTarget('area', target);

  useEffect(() => {
    if (!key) return;
    return () => {
      setArea(key, []);
      setToolMessage(key, null);
    };
  }, [key]);

  const photoKey = focused?.kind === 'tool' && focused.panel === 'photo' ? focused.key : undefined;
  useEffect(() => {
    if (!photoKey) return;
    return () => setToolMessage(photoKey, null);
  }, [photoKey]);

  return null;
}
