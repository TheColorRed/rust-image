import { FilePicker, type PickedImage } from '@/src/components/file-picker';
import type { PluginFilePickerSource, PluginInspectorItem } from '@/src/lib/plugins/plugin-inspector';
import { pluginEditorItems, pluginEditorPicked, pluginEditorProjectId, pluginEditorProjectId$ } from '@/src/state/plugin-editor';
import { pluginAssetList, pluginAssetPath } from '@alakazam/mobile';
import { memo, useMemo } from 'react';
import { useObservable } from 'react-rx';
import { StyleSheet } from 'react-native';
import { InspectorRow } from './inspector-row';
import { warn } from '@/src/lib/log';
import { errorMessage } from '@/src/lib/utils/error-message';

export type InspectorFiles = (item: Extract<PluginInspectorItem, { kind: 'file-picker' }>, files: PickedImage[]) => void;

type Props = {
  /** Names the picker among the plugin's controls, which is what its images are kept under and how its current settings are found. */
  itemKey: string;
  label: string;
  source: PluginFilePickerSource;
  /** The plugin that made the picker, whose own files `assets` is a folder of. */
  pluginId: string;
  /** Where the plugin's own images are (folders or files, as the plugin named them), which can be chosen too and give the picker a button for them. */
  assets?: string | string[];
  multiple: boolean;
  /** The picker's images changed: more were picked, or some were removed. Gets the picker and the full list. */
  onFiles: InspectorFiles;
};

/**
 * The button of a file picker a plugin put in its inspector. The pictures it holds are shown by `ImageThumbs`, which the inspector puts
 * under it. It is drawn again only when its own settings change.
 */
export const InspectorFilePicker = memo(function InspectorFilePicker({ itemKey, label, source, pluginId, assets, multiple, onFiles }: Props) {
  // The workspace's own project is left out of the project grid, since a picture cannot be picked into the project it is in.
  const projectId = useObservable(pluginEditorProjectId$, pluginEditorProjectId.value);
  // The images of the plugin's folder, found when the picker is made and not each time it is drawn.
  // The plugin makes a new list each time it runs, so the places are compared by what they say.
  const where = JSON.stringify(assets ?? null);
  const images = useMemo<PickedImage[] | undefined>(() => {
    const places: string[] = JSON.parse(where) === null ? [] : [JSON.parse(where)].flat();
    if (!places.length) return undefined;
    try {
      return [...new Set(places.flatMap(place => pluginAssetList(pluginId, place)))].sort().map(file => {
        const uri = `file://${pluginAssetPath(pluginId, file)}`;
        return { uri, name: file.slice(file.lastIndexOf('/') + 1), fileCopyUri: uri };
      });
    } catch (error) {
      warn('plugins', `The plugin ${pluginId} has no images in ${where}:`, errorMessage(error));
      return undefined;
    }
  }, [pluginId, where]);
  return (
    <InspectorRow label={label}>
      <FilePicker
        title={label}
        hideTitle
        source={source}
        excludeProjectId={projectId}
        assets={images}
        multiple={multiple}
        variant="inline"
        onPick={added => {
          const item = pluginEditorItems.value.find(each => each.key === itemKey);
          if (item?.kind === 'file-picker') onFiles(item, [...(pluginEditorPicked.value[itemKey] ?? []), ...added]);
        }}
        showPreview={false}
        style={styles.picker}
      />
    </InspectorRow>
  );
});

const styles = StyleSheet.create({
  picker: { width: '100%' },
});
