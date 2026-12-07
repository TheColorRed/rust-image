import { Subscription } from 'rxjs';
import type { PickedImage } from '@/src/components/file-picker';
import { pluginModules } from '@/src/lib/plugins/plugin-host';
import { pluginInspectorApi, removePluginInspectorItems, type PluginInspectorItem } from '@/src/lib/plugins/plugin-inspector';
import { autosavePluginProject, restorePluginProject, type PluginProjectRef } from '@/src/lib/plugins/plugin-project';
import { actionTrace } from '@/src/lib/plugins/action-trace';
import { runPluginScript } from '@/src/lib/plugins/plugin-script';
import type { Project } from '@/src/lib/project/project-store';
import {
  pluginEditorBuilding,
  pluginEditorCanvas,
  pluginEditorControlsError,
  pluginEditorHasControls,
  pluginEditorGroups,
  pluginEditorHasInspector,
  pluginEditorInspectorError,
  pluginEditorInspectorOpen,
  pluginEditorItems,
  pluginEditorPicked,
  pluginEditorPreviewError,
  pluginEditorProjectId,
  pluginEditorRebuild$,
  pluginEditorSaved,
  pluginEditorRedraw,
} from '@/src/state/plugin-editor';
import type { CanvasLike } from '@abra/core/canvas';
import { readPluginScript } from '@alakazam/mobile';
import { errorMessage } from '@/src/lib/utils/error-message';
import { warn } from '@/src/lib/log';

/** A workspace a plugin adds, as the plugins screen lists it. `project` is the saved project it opens, when it opens one. */
export type PluginWorkspaceInfo = { pluginId: string; id: string; title: string; entryPath: string; project?: Project };

/** What the open workspace's script exports. Every export is optional, and a workspace shows only the parts it exports. */
type WorkspaceModule = {
  /** Adds the controls of the inspector beside the preview. */
  inspectorGUI?: () => void;
  /** Adds the controls of the bar under the preview. Made the way `inspectorGUI` is. */
  controlsGUI?: () => void;
  /** Returns the canvas the preview shows, or nothing, or a promise of it, for a canvas that takes a while to make (read pictures with
   * `Image.readAsync`, which runs off the JavaScript thread, and not with a loop of image work on it). Called when the workspace opens and after
   * each change that is not a drag; the canvas the plugin returns again is the one already on show, with whatever the plugin changed in
   * it. While a promise is pending the canvas on show stays, with a spinner over it, and only the newest call's canvas is shown. The
   * plugin owns every canvas it makes, including one that arrives after a newer call or after the workspace closed. */
  previewCanvas?: () => CanvasLike | null | undefined | Promise<CanvasLike | null | undefined>;
  /** Called when the workspace closes, so the plugin can free what it made. */
  dispose?: () => void;
};

/** The surfaces a workspace's controls are made for, and the export that makes the controls of each. */
const SURFACES = [
  { surface: 'inspector', run: 'inspectorGUI', has: pluginEditorHasInspector, error: pluginEditorInspectorError },
  { surface: 'controls', run: 'controlsGUI', has: pluginEditorHasControls, error: pluginEditorControlsError },
] as const;

/** What is open, so a change to a control can run the plugin again. `null` when no workspace is open. */
let open: { rebuild: () => void } | null = null;

/** Why something failed, in words: a native error keeps its explanation in `inner`, not in `message`. */

/**
 * Opens a workspace: runs its script, lets it make its controls and its canvas, and puts what it made in the plugin editor state, which
 * the screen only shows. Returns the function that closes it, which tells the plugin and clears the state.
 *
 * What the user does is saved into `project` (see `plugin-project`), which the workspace makes when the first picture is picked. The
 * screen owns the reference so a workspace that opens again, as when the plugin is updated while it is open, keeps the same project.
 */
export function openPluginWorkspace(workspace: PluginWorkspaceInfo, project: PluginProjectRef): () => void {
  pluginEditorInspectorOpen.next(false);
  pluginEditorHasInspector.next(false);
  pluginEditorHasControls.next(false);
  pluginEditorItems.next([]);
  pluginEditorInspectorError.next(null);
  pluginEditorControlsError.next(null);
  pluginEditorCanvas.next(null);
  pluginEditorPreviewError.next(null);
  pluginEditorBuilding.next(false);
  pluginEditorPicked.next({});
  pluginEditorGroups.next({});
  // What the plugin kept with the project is there before its script runs, so it can read it the first time it needs it.
  pluginEditorSaved.next(project.current?.plugin?.state ?? {});
  pluginEditorProjectId.next(project.current?.id);
  removePluginInspectorItems(workspace.pluginId);
  open = null;
  let module: WorkspaceModule | null = null;
  let stopSaving: (() => void) | undefined;
  // A control that needs the plugin run again (a size typed in) says so here.
  const rebuilds = pluginEditorRebuild$.subscribe(() => open?.rebuild());
  // What the plugin listens to through `events` ends when the workspace closes.
  const events = new Subscription();
  try {
    // The controls a plugin adds while one of its exports runs are collected here, for the surface that export is for.
    let collecting: PluginInspectorItem[] | null = null;
    actionTrace.since('the workspace began opening');
    const source = readPluginScript(workspace.entryPath);
    if (__DEV__) console.log(`[plugin] ${workspace.pluginId} ${workspace.id}: ${source.length} bytes of script, ${source.includes('the plugin began') || source.includes('rebuilding ') ? 'with' : 'without'} the collage step tracing`);
    module = runPluginScript(
      source,
      pluginModules(
        workspace.pluginId,
        events,
        pluginInspectorApi(workspace.pluginId, item => {
          collecting?.push(item);
        }),
      ),
      `${workspace.title} workspace`,
    ) as WorkspaceModule;
    const script = module;

    /** Runs one export that makes controls, and puts what it made in the state in place of that surface's last controls. */
    const makeControls = ({ surface, run, error }: (typeof SURFACES)[number]) => {
      const render = script[run];
      if (typeof render !== 'function') return;
      collecting = [];
      try {
        render();
        error.next(null);
      } catch (failure) {
        error.next(errorMessage(failure));
      } finally {
        // Two controls can share a label, so each is named by its surface, its kind, its label and how many came before it with them.
        const seen = new Map<string, number>();
        const made = (collecting ?? []).map(item => {
          const name = `${surface}:${item.kind}:${item.label}`;
          const count = seen.get(name) ?? 0;
          seen.set(name, count + 1);
          // A change to a control is the start of what is timed, so it is named in the log as it happens.
          const traced: Record<string, unknown> = { ...item, surface, key: `${name}:${count}` };
          for (const handler of ['onChange', 'onPick'] as const) {
            const original = (item as Record<string, unknown>)[handler];
            if (typeof original === 'function') {
              traced[handler] = (...args: unknown[]) => {
                actionTrace.start(item.label, args[0]);
                return (original as (...values: unknown[]) => unknown)(...args);
              };
            }
          }
          return traced as PluginInspectorItem;
        });
        collecting = null;
        pluginEditorItems.next([...pluginEditorItems.value.filter(item => item.surface !== surface), ...made]);
      }
    };

    // Each call is numbered, and only the newest one's canvas is shown: a call that was slow and has been replaced is out of date.
    let previewRun = 0;
    const makePreview = async () => {
      if (typeof script.previewCanvas !== 'function') return;
      const run = ++previewRun;
      pluginEditorBuilding.next(true);
      // A rebuild nobody asked for with a control (the plugin finishing a slider, a project opening) is timed too.
      if (!actionTrace.waiting()) actionTrace.start('(a rebuild the plugin asked for)');
      actionTrace.note('the plugin began making the canvas');
      try {
        const made = await script.previewCanvas();
        actionTrace.note('the plugin finished making the canvas');
        if (run !== previewRun || open === null) return;
        pluginEditorCanvas.next(made ?? null);
        pluginEditorPreviewError.next(null);
        // The controls were made before this canvas, so a control that depends on what the canvas made (a cell's frame) is made again.
        if (typeof script.inspectorGUI === 'function') makeControls(SURFACES[0]);
        // The plugin may have changed the canvas it returned again, so the preview looks at it again.
        pluginEditorRedraw.next();
      } catch (failure) {
        if (run === previewRun) pluginEditorPreviewError.next(errorMessage(failure));
      } finally {
        if (run === previewRun) pluginEditorBuilding.next(false);
      }
    };

    actionTrace.since('the plugin script ran and its controls were made');
    open = {
      rebuild: () => {
        for (const surface of SURFACES) if (typeof script[surface.run] === 'function') makeControls(surface);
        void makePreview();
      },
    };
    for (const surface of SURFACES) surface.has.next(typeof script[surface.run] === 'function');
    open.rebuild();
    if (project.current) restorePluginProject(project.current, open.rebuild);
    stopSaving = autosavePluginProject(workspace, project);
  } catch (failure) {
    warn('plugins', `Could not open the ${workspace.title} workspace:`, errorMessage(failure));
    // A workspace that fails to load still opens its inspector, which says why.
    pluginEditorInspectorError.next(errorMessage(failure));
    pluginEditorHasInspector.next(true);
  }
  return () => {
    // Before the state is cleared below, so the last changes are written.
    stopSaving?.();
    rebuilds.unsubscribe();
    events.unsubscribe();
    open = null;
    try {
      module?.dispose?.();
    } catch (failure) {
      warn('plugins', `The ${workspace.title} workspace could not clean up:`, failure);
    }
    removePluginInspectorItems(workspace.pluginId);
    pluginEditorItems.next([]);
    pluginEditorCanvas.next(null);
    pluginEditorSaved.next({});
    pluginEditorProjectId.next(undefined);
  };
}

/** A file picker's images changed, whether images were picked or removed. Keeps the list, tells the plugin the whole list, then runs the plugin again. */
export function updatePluginFiles(item: Extract<PluginInspectorItem, { kind: 'file-picker' }>, files: PickedImage[]) {
  pluginEditorPicked.next({ ...pluginEditorPicked.value, [item.key]: files });
  try {
    item.onPick(files);
  } finally {
    open?.rebuild();
  }
}
