import { useTheme } from '@/src/lib/ui/theme';
import { errorCodes, isErrorWithCode, keepLocalCopy, pick, types } from '@react-native-documents/picker';
import ImagePlus from 'lucide-react-native/icons/image-plus';
import { useMemo, useRef, useState } from 'react';
import { Alert, Button, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { AssetImagePicker } from './asset-image-picker';
import { Card, CardHeader } from './card';
import { ProjectImagePicker } from './project-image-picker';

export interface PickedImage {
  uri: string;
  name?: string;
  size?: number | null;
  mimeType?: string | null;
  fileCopyUri?: string | null;
}

export interface FilePickerProps {
  /** Called once with every image that was chosen and copied, in the order they were chosen. */
  onPick?: (assets: PickedImage[]) => void;
  title?: string;
  subtitle?: string;
  variant?: 'default' | 'card' | 'inline';
  /** For the inline variant: leave out the title, when the caller shows the name beside the control. The button then fills the width. */
  hideTitle?: boolean;
  showPreview?: boolean;
  multiple?: boolean;
  /** Where to pick from: the device's files, the saved projects (their edited images), or both. Defaults to `'file-system'`. */
  source?: 'file-system' | 'projects' | 'both';
  /** A project to leave out of the project grid, such as the one being edited. */
  excludeProjectId?: string;
  /** Images to choose from besides the device's files and the projects, such as the ones a plugin ships. Gives the picker a button for them. */
  assets?: PickedImage[];
  style?: any;
}

/**
 * Android-native image picker using the system document picker.
 * Uses the platform file chooser to select an existing image and returns its metadata + URI.
 */
export function FilePicker({
  onPick,
  title = 'Pick image from device',
  subtitle = 'Browse this device or a connected photo app',
  variant = 'default',
  hideTitle = false,
  showPreview = true,
  multiple = true,
  source = 'file-system',
  excludeProjectId,
  assets,
  style,
}: FilePickerProps) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: { width: '100%', gap: 8 },
        row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
        inlineRow: { width: '100%', minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
        inlineButton: { minHeight: 36, minWidth: 88, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
        inlineButtonText: { color: '#fff', fontSize: 14, fontWeight: '600' },
        badge: { color: colors.success, fontSize: 12 },
        error: { color: colors.danger },
        preview: { gap: 6 },
        label: { fontWeight: '600', color: colors.textPrimary },
        image: { width: '100%', height: 220, borderRadius: 12, backgroundColor: colors.placeholder },
        meta: { gap: 2 },
        metaText: { fontSize: 12, color: colors.textSecondary },
      }),
    [colors],
  );
  const picking = useRef(false);
  const [selected, setSelected] = useState<PickedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const hasAssets = !!assets?.length;
  const fromProjects = source !== 'file-system';
  const fromDevice = source !== 'projects';

  /**
   * The button: the device's chooser, or a grid (the projects, or else the assets) that has a button for each of the other places to choose from.
   */
  const openPicker = fromProjects ? () => setProjectsOpen(true) : hasAssets ? () => setAssetsOpen(true) : openDevicePicker;

  async function openDevicePicker() {
    if (picking.current) return;
    picking.current = true;
    try {
      const [first, ...rest] = await pick({ type: [types.images], allowMultiSelection: multiple });
      const files = [first, ...rest];

      // Android returns content:// URIs; copy them into the app cache so they have real file paths. Results come back in order.
      const [firstCopy, ...restCopies] = await keepLocalCopy({
        files: [
          { uri: first.uri, fileName: first.name ?? 'image' },
          ...rest.map(file => ({ uri: file.uri, fileName: file.name ?? 'image' })),
        ],
        destination: 'cachesDirectory',
      });
      const failures: string[] = [];
      const assets: PickedImage[] = [];
      [firstCopy, ...restCopies].forEach((copy, index) => {
        const file = files[index];
        if (copy.status !== 'success') {
          failures.push(`${file.name ?? 'image'}: ${copy.copyError}`);
          return;
        }
        const asset: PickedImage = {
          uri: copy.localUri,
          name: file.name ?? 'image',
          size: file.size,
          mimeType: file.type,
          fileCopyUri: copy.localUri,
        };
        assets.push(asset);
      });
      if (assets.length > 0) {
        setSelected(assets[assets.length - 1]);
        onPick?.(assets);
      }
      setError(failures.length > 0 ? `Could not copy ${failures.length} image(s):\n${failures.join('\n')}` : null);
    } catch (e: any) {
      if (isErrorWithCode(e) && (e.code === errorCodes.OPERATION_CANCELED || e.code === errorCodes.IN_PROGRESS)) {
        return;
      }
      setError(String(e?.message ?? e));
      Alert.alert('Pick failed', String(e?.message ?? e));
    } finally {
      picking.current = false;
    }
  }

  return (
    <View style={[styles.container, style]}>
      {variant === 'card' ? (
        <Card title={title} subtitle={subtitle} onPress={openPicker}>
          <CardHeader icon={ImagePlus} title={title} subtitle={subtitle} />
        </Card>
      ) : variant === 'inline' ? (
        <View style={styles.inlineRow}>
          {hideTitle ? null : <Text numberOfLines={1} style={[styles.label, { flex: 1 }]}>{title}</Text>}
          <Pressable accessibilityRole="button" accessibilityLabel={`${title}: choose image`} style={[styles.inlineButton, hideTitle && { flex: 1 }]} onPress={openPicker}>
            <Text style={styles.inlineButtonText}>Choose</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.row}>
          <Button title={title} onPress={openPicker} />
          {Platform.OS === 'android' && <Text style={styles.badge}>Android native picker</Text>}
        </View>
      )}

      {error && <Text style={styles.error}>{error}</Text>}

      {fromProjects ? (
        <ProjectImagePicker
          visible={projectsOpen}
          multiple={multiple}
          excludeId={excludeProjectId}
          onBrowseDevice={fromDevice ? openDevicePicker : undefined}
          onBrowseAssets={hasAssets ? () => setAssetsOpen(true) : undefined}
          onPick={picked => {
            setSelected(picked[picked.length - 1]);
            onPick?.(picked);
          }}
          onClose={() => setProjectsOpen(false)}
        />
      ) : null}
      {hasAssets ? (
        <AssetImagePicker
          visible={assetsOpen}
          multiple={multiple}
          images={assets}
          onBrowseDevice={fromDevice && !fromProjects ? openDevicePicker : undefined}
          onBrowseProjects={fromProjects ? () => setProjectsOpen(true) : undefined}
          onPick={picked => {
            setSelected(picked[picked.length - 1]);
            onPick?.(picked);
          }}
          onClose={() => setAssetsOpen(false)}
        />
      ) : null}

      {showPreview && selected && (
        <View style={styles.preview}>
          <Text style={styles.label}>Selected image</Text>
          <Image source={{ uri: selected.uri }} style={styles.image} resizeMode="cover" />
          <View style={styles.meta}>
            {selected.name && <Text style={styles.metaText}>Name: {selected.name}</Text>}
            {selected.mimeType && <Text style={styles.metaText}>Type: {selected.mimeType}</Text>}
            {selected.size != null && <Text style={styles.metaText}>Size: {Math.round(selected.size / 1024)} KB</Text>}
            <Text style={styles.metaText}>URI: {selected.uri}</Text>
          </View>
        </View>
      )}
    </View>
  );
}
