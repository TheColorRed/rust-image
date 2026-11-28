import { Subscription } from 'rxjs';
import { pluginsFolder, readPluginScript, scanPlugins, type PluginInfo } from '@alakazam/mobile';
import { pluginModules } from '@/src/lib/plugins/plugin-host';
import { runPluginScript } from '@/src/lib/plugins/plugin-script';

/**
 * Plugin scripts the app runs when asked, not ones that make a control: a `scripts` contribution, found by the capability it gives
 * (`assistant`), and a `buttons` contribution, run when its button is tapped. A script is loaded the first time it is needed and kept while
 * that version of its plugin is installed; a plugin that changes version or is removed has its scripts dropped, so this never grows past the
 * scripts of the plugins installed.
 */

/** A loaded script: the default export, with the plugin version it came from and what ends its event subscriptions. */
type Loaded = { plugin: string; version: string; script: unknown; events: Subscription };

/** Loaded scripts by plugin id and script path. */
const loaded = new Map<string, Loaded>();

/** The plugins installed that can be used, and drops the scripts of any that are gone or changed version. */
const usablePlugins = (): PluginInfo[] => {
  const plugins = scanPlugins(pluginsFolder()).plugins.filter(plugin => plugin.missingDependencies.length === 0);
  const current = new Map(plugins.map(plugin => [plugin.id, plugin.version]));
  for (const [key, was] of loaded) {
    if (current.get(was.plugin) !== was.version) {
      was.events.unsubscribe();
      loaded.delete(key);
    }
  }
  return plugins;
};

/** The default export of the script at `entryPath` of `plugin`, loaded once. Fails when the script does not load. */
const scriptOf = (plugin: PluginInfo, entryPath: string, title: string): unknown => {
  const key = `${plugin.id}\n${entryPath}`;
  if (!loaded.has(key)) {
    const events = new Subscription();
    const script = runPluginScript(readPluginScript(entryPath), pluginModules(plugin.id, events), `${plugin.name}: ${title}`).default;
    loaded.set(key, { plugin: plugin.id, version: plugin.version, script, events });
  }
  return loaded.get(key)!.script;
};

/**
 * The default export of the script of an installed, usable plugin that gives `capability`, or `undefined` when no plugin gives it. Fails when
 * the script does not load.
 */
export const pluginScript = <T>(capability: string): T | undefined => {
  for (const plugin of usablePlugins()) {
    const script = plugin.scripts.find(each => each.capabilities.includes(capability));
    if (script) return scriptOf(plugin, script.entryPath, script.title) as T;
  }
  return undefined;
};

/** A button a plugin adds: what it shows, and what tapping it does. */
export type PluginButton = { key: string; label: string; icon: string; press: () => Promise<void> };

/**
 * The buttons the installed, usable plugins add to `place` (`editor-toolbar`), in the order of the plugins. Pressing one runs its script's
 * default export; a script that fails to load or throws rejects, for the caller to show.
 */
export const pluginButtons = (place: string): PluginButton[] =>
  usablePlugins().flatMap(plugin =>
    plugin.buttons
      .filter(button => button.place === place)
      .map(button => ({
        key: `${plugin.id}.${button.id}`,
        label: button.label,
        icon: button.icon,
        press: async () => {
          const run = scriptOf(plugin, button.entryPath, button.label);
          if (typeof run !== 'function') throw new Error(`${plugin.name}: the button ${button.label} has no default export that is a function.`);
          await run();
        },
      })),
  );
