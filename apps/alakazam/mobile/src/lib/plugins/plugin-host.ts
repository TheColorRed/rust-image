import { pluginInspectorApi, type PluginInspectorApi } from '@/src/lib/plugins/plugin-inspector';
import { holdsNotReal, warnNotReal } from '@/src/lib/plugins/plugin-values';
import type { ScriptModules } from '@/src/lib/plugins/plugin-script';
import * as sdk from '@/src/lib/plugins/sdk-runtime';
import {
  pluginAssetList,
  pluginAssetPath,
  pluginSaveImport,
  pluginSaveList,
  pluginSavePathOf,
  pluginSaveRead,
  pluginSaveRemove,
  pluginSaveWrite,
} from '@alakazam/mobile';
import * as abra from '@abra/core';
import * as adjustments from '@abra/core/adjustments';
import * as animation from '@abra/core/animation';
import * as beauty from '@abra/core/beauty';
import * as blend from '@abra/core/blend';
import * as canvas from '@abra/core/canvas';
import * as color from '@abra/core/color';
import * as drawing from '@abra/core/drawing';
import * as fill from '@abra/core/fill';
import * as filters from '@abra/core/filters';
import * as geometry from '@abra/core/geometry';
import * as gradient from '@abra/core/gradient';
import * as image from '@abra/core/image';
import * as mask from '@abra/core/mask';
import * as sprites from '@abra/core/sprites';
import * as table from '@abra/core/table';
import * as tools from '@abra/core/tools';
import * as transform from '@abra/core/transform';
import * as typography from '@abra/core/typography';
import type { Observable, Subscription } from 'rxjs';

/**
 * The modules a plugin script can import: the Abra library, in the same parts the app imports it by, and `@alakazam/sdk` (see
 * `sdk-runtime.ts`). A script that imports anything else does not load.
 */
const BASE_PLUGIN_MODULES: ScriptModules = {
  '@abra/core': abra,
  '@abra/core/adjustments': adjustments,
  '@abra/core/animation': animation,
  '@abra/core/beauty': beauty,
  '@abra/core/blend': blend,
  '@abra/core/canvas': canvas,
  '@abra/core/color': color,
  '@abra/core/drawing': drawing,
  '@abra/core/fill': fill,
  '@abra/core/filters': filters,
  '@abra/core/geometry': geometry,
  '@abra/core/gradient': gradient,
  '@abra/core/image': image,
  '@abra/core/mask': mask,
  '@abra/core/sprites': sprites,
  '@abra/core/table': table,
  '@abra/core/tools': tools,
  '@abra/core/transform': transform,
  '@abra/core/typography': typography,
  '@alakazam/sdk': sdk,
};

/** Give each plugin a toolkit instance whose key helper is scoped to its manifest ID, and whose event subscriptions end with `subscriptions`. */
export const pluginModules = (
  pluginId: string,
  subscriptions: Subscription,
  inspector: PluginInspectorApi = pluginInspectorApi(pluginId),
): ScriptModules => {
  // Every subscription a plugin makes is added to `subscriptions`, which the caller cancels when the plugin closes.
  const events = Object.fromEntries(
    Object.entries(sdk.app.events).map(([name, stream$]) => [
      name,
      {
        subscribe: (next: (value: never) => void) => {
          const subscription = (stream$ as Observable<never>).subscribe(next);
          subscriptions.add(subscription);
          return subscription;
        },
      },
    ]),
  ) as unknown as typeof sdk.app.events;
  const pluginApi = {
    ...sdk,
    app: {
      ...sdk.app,
      events,
      assets: {
        path: (relative: string) => pluginAssetPath(pluginId, relative),
        list: (where: string | string[]) => [...new Set([where].flat().flatMap(place => pluginAssetList(pluginId, place)))].sort(),
      },
      saved: {
        ...sdk.app.saved,
        set: (name: string, value: unknown) => {
          // A number that is not real is written as `null` and read back as nothing, which is how a setting is lost. It is said in the log.
          if (holdsNotReal(value)) warnNotReal(pluginId, `what it kept as "${name}"`, 'null');
          sdk.app.saved.set(name, value);
        },
      },
      // What the plugin keeps across projects, in a folder of its own that stays when the plugin is removed.
      saves: {
        list: () => pluginSaveList(pluginId),
        read: (name: string) => pluginSaveRead(pluginId, name) ?? undefined,
        write: (name: string, text: string) => pluginSaveWrite(pluginId, name, text),
        importFile: (name: string, source: string) => pluginSaveImport(pluginId, name, source),
        pathOf: (name: string) => pluginSavePathOf(pluginId, name) ?? undefined,
        remove: (name: string) => pluginSaveRemove(pluginId, name),
      },
      gestures: {
        claimPinch: (claim: Parameters<typeof sdk.app.gestures.claimPinch>[0]) => {
          const claimed = sdk.app.gestures.claimPinch(claim);
          subscriptions.add(claimed);
          return claimed;
        },
      },
      gizmos: {
        ...sdk.app.gizmos,
        pickPoint: (name: string, onPick: Parameters<typeof sdk.app.gizmos.pickPoint>[1]) => {
          const picking = sdk.app.gizmos.pickPoint(name, onPick);
          subscriptions.add(picking);
          return picking;
        },
      },
    },
    toolKey: (id: string) => `${pluginId}.${id}`,
    // `refresh`, `redraw` and `open` are the same for every plugin; the controls are the plugin's own.
    inspector: { refresh: sdk.inspector.refresh, redraw: sdk.inspector.redraw, open: sdk.inspector.open, ...inspector },
  };
  return { ...BASE_PLUGIN_MODULES, '@alakazam/sdk': pluginApi, '@alakazam/plugin-toolkit': pluginApi };
};
