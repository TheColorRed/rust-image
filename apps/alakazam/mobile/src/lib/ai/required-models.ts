import { devWarn } from '@/src/lib/log';
import { AppState } from 'react-native';
import { installPluginWithDependencies, refreshAiModels, syncAiModels } from '@/src/lib/ai/ai-model-catalog';
import { errorMessage } from '@/src/lib/utils/error-message';
import { aiModelList, aiModelsVersion } from '@/src/state/ai-models';
import { pluginList } from '@/src/state/plugins';
import { pluginsFolder, scanPlugins } from '@alakazam/mobile';

/**
 * Which of two versions (`1.2.0`, `1.10`) is newer: negative when `a` is older than `b`, positive when newer, 0 when the same. Each part is
 * compared as a number; a missing part is 0, and a part that is not a number (`1.0.0-beta`) counts by its leading digits.
 */
const compareVersions = (a: string, b: string): number => {
  const parts = (version: string) => version.split('.').map(part => parseInt(part, 10) || 0);
  const [left, right] = [parts(a), parts(b)];
  for (let at = 0; at < Math.max(left.length, right.length); at++) {
    const difference = (left[at] ?? 0) - (right[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
};

/**
 * Required plugins are a forced download. The catalog says which they are (`required: true` on an entry, honored only for the team's own
 * plugins: see `requiredByCatalog` in `ai-model-catalog`), so one can be added, changed or dropped without a new version of the app. Each
 * is installed in the background without asking, updated when the catalog lists a newer version, shown under Required on the Plugins
 * screen, and cannot be deleted there. Today that is the text model that finds the tool that does what a person typed.
 */

/** How long to wait before trying again after a failure: doubling from the first, up to the last. */
const FIRST_RETRY_MS = 30_000;
const LAST_RETRY_MS = 10 * 60_000;

/** Set while the required plugins are being installed, so a second call while it runs waits for the same work and does not start more. */
let installing: Promise<boolean> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let retryMs = FIRST_RETRY_MS;
let listening: ReturnType<typeof AppState.addEventListener> | undefined;

/** Reads the catalog and installs every required plugin that is missing or out of date. True when they are all on the device afterwards. */
const install = (): Promise<boolean> => {
  installing ??= (async () => {
    await refreshAiModels();
    // A required plugin is installed when it is missing or older than the catalog's. One that is newer (a version still being made, sent
    // from the plugin development server) is left as it is: going back to the catalog's would undo it.
    const installed = new Map(scanPlugins(pluginsFolder()).plugins.map(plugin => [plugin.id, plugin.version]));
    const needed = (id: string, version: string) => {
      const has = installed.get(id);
      return has === undefined || compareVersions(has, version) < 0;
    };
    const missing = new Set([
      ...aiModelList.value.flatMap(model =>
        model.required && model.source.type === 'plugin' && needed(model.source.pluginId, model.source.version) ? [model.source.pluginId] : [],
      ),
      ...pluginList.value.filter(plugin => plugin.required && needed(plugin.id, plugin.version)).map(plugin => plugin.id),
    ]);
    for (const id of missing) await installPluginWithDependencies(id, { update: () => {} });
    if (missing.size > 0) {
      syncAiModels();
      aiModelsVersion.next(aiModelsVersion.value + 1);
    }
    return true;
  })()
    .catch(error => {
      devWarn('plugins', 'the required plugins could not be installed, trying again later:', errorMessage(error));
      return false;
    })
    .finally(() => {
      installing = undefined;
    });
  return installing;
};

/** Installs now, and after a failure (no network) tries again later and whenever the app comes back to the front, until it succeeds. */
const installUntilDone = async () => {
  clearTimeout(retry);
  retry = undefined;
  if (await install()) {
    retryMs = FIRST_RETRY_MS;
    return;
  }
  retry = setTimeout(installUntilDone, retryMs);
  retryMs = Math.min(retryMs * 2, LAST_RETRY_MS);
};

/** Makes sure the required plugins are on this device: called once when the app starts. One listener and at most one timer for the run. */
export const installRequiredModels = () => {
  installUntilDone();
  // React can run the start-up effect twice in development, so the listener is added only once.
  listening ??= AppState.addEventListener('change', state => {
    if (state === 'active' && retry !== undefined) installUntilDone();
  });
};
