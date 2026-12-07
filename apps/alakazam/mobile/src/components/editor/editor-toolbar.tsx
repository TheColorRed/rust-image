import Bug from 'lucide-react-native/icons/bug';
import Copy from 'lucide-react-native/icons/copy';
import CircleQuestionMark from 'lucide-react-native/icons/circle-question-mark';
import Library from 'lucide-react-native/icons/library';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import ScanFace from 'lucide-react-native/icons/scan-face';
import Save from 'lucide-react-native/icons/save';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import Share2 from 'lucide-react-native/icons/share-2';
import X from 'lucide-react-native/icons/x';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useObservable } from 'react-rx';
import { DeveloperDialog } from '@/src/components/editor/developer-dialog';
import { ImageInfoDialog } from '@/src/components/editor/image-info-dialog';
import { PresetDialog } from '@/src/components/editor/preset-dialog';
import { type EditablePhoto } from '@/src/lib/editor/edit-source';
import { resetEdits } from '@/src/lib/editor/editor-history';
import { regenerateAiAnalyses } from '@/src/lib/ai/ai-analyses';
import { aiProgress, aiProgress$ } from '@/src/state/ai-progress';
import { saveEditedPhotoToGallery, saveOpenProject, shareEditedPhoto } from '@/src/lib/editor/editor-session';
import { openProject } from '@/src/state/project-session';
import { copyProject } from '@/src/state/projects';
import { ExportDialog, type ExportDialogItem } from '@/src/components/export-dialog';
import type { ExportFormat } from '@/src/state/settings';
import { errorMessage } from '@/src/lib/utils/error-message';
import { warn } from '@/src/lib/log';
import { editorPreview } from '@/src/lib/editor/editor-preview';
import { useTheme } from '@/src/lib/ui/theme';
import { closeRequested, closeRequested$ } from '@/src/state/commands';
import { timeline$ } from '@/src/state/history';
import { adjustments, appliedActions } from '@/src/state/edits';
import { sessionBaseImage } from '@/src/state/session';
import { pluginButtons } from '@/src/lib/plugins/plugin-scripts';
import { lucideIcon } from '@/src/lib/ui/lucide-icon';
import { pluginControlsVersion$ } from '@/src/state/plugins';
import { ArrowLeftIcon } from 'lucide-react-native';

/** One thing the top bar offers: its name (shown in the drawer, and read aloud), its icon and what it does. */
type ToolbarAction = { key: string; label: string; icon: LucideIcon; onPress: () => void; disabled?: boolean };

/** The size of a round button of the bar and the gap between two, which is how the bar tells whether its buttons fit in a row. */
const BUTTON_SIZE = 40;
const BUTTON_GAP = 12;

export interface EditorToolbarProps {
  photo?: EditablePhoto;
  onClose: () => void;
  title?: string;
  rightActions?: ReactNode;
}

/**
 * The buttons floating over the photo: close on the left, and on the right what can be done with the photo (save, share, presets, its
 * information, reset) and the buttons plugins add (`editor-toolbar`). When they do not fit, a More button lists them in a drawer.
 */
export function EditorToolbar({ photo, onClose, title, rightActions }: EditorToolbarProps) {
  // A reopened project restores its recipe but not its undo timeline. Include the live edit state
  // so Reset remains available for saved adjustments and actions after reopening, and the saved base: the picture a
  // step that changed pixels left (a generated or removed object, a healed blemish, a crop), which no recipe holds.
  const hasTimelineEdits = useObservable(timeline$, { entries: [], cursor: 0 }).entries.length > 0;
  const hasAdjustmentEdits = Object.keys(useObservable(adjustments, {})).length > 0;
  const hasActionEdits = useObservable(appliedActions, []).length > 0;
  const hasSavedBase = useObservable(sessionBaseImage, sessionBaseImage.value) !== null;
  const hasEdits = hasTimelineEdits || hasAdjustmentEdits || hasActionEdits || hasSavedBase;
  // Finding everything again while a model is running would throw away what it is about to give back, so the button waits for it.
  const aiWorking = Object.keys(useObservable(aiProgress$, aiProgress.value)).length > 0;
  const { colors } = useTheme();
  // The dialog that is open, if any. Only one can be, so it is one value and not a flag for each.
  const [dialog, setDialog] = useState<'save' | 'presets' | 'info' | 'developer' | null>(null);
  const [sharing, setSharing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [barWidth, setBarWidth] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // The plugins' buttons are read again when a plugin is installed, changed or removed.
  const pluginsVersion = useObservable(pluginControlsVersion$, 0);
  const buttons = useMemo(() => (photo ? pluginButtons('editor-toolbar') : []), [photo, pluginsVersion]);
  const exportItems = useMemo(
    () => photo ? [{ id: 'editor-photo', uri: photo.uri, name: photo.fileName ?? photo.project?.name ?? 'photo.jpg' }] : [],
    [photo?.fileName, photo?.project?.name, photo?.uri],
  );
  const saveCurrentPhoto = async (_item: ExportDialogItem, fileName: string, format: ExportFormat, quality: number) =>
    saveEditedPhotoToGallery(fileName, format, quality);
  const styles = useMemo(() => createStyles(colors), [colors]);

  useEffect(() => {
    const subscription = closeRequested$.subscribe(onClose);
    return () => subscription.unsubscribe();
  }, [onClose]);

  // The button sits on a constant dark scrim (see `overlayButton` in the theme), not the app's
  // chrome, so its icon stays a fixed white regardless of theme.
  const overlayIconColor = '#fff';

  // What the bar offers, each with a name and an icon. When the bar is wide enough they are icons in a row; when it is not (a phone held
  // upright), they are listed with their names in a drawer that the More button opens. A plugin's buttons always stay in the row.
  const actions: ToolbarAction[] = [
    ...(photo
      ? [
          { key: 'save', label: 'Save to device', icon: Save, onPress: () => setDialog('save') },
          {
            key: 'share',
            label: 'Share',
            icon: Share2,
            disabled: sharing,
            onPress: () => {
              setSharing(true);
              shareEditedPhoto()
                .catch(error => Alert.alert('Could not share the photo', errorMessage(error)))
                .finally(() => setSharing(false));
            },
          },
          ...(photo.project && !photo.project.plugin
            ? [
                {
                  key: 'copy',
                  label: 'Make a copy to keep editing',
                  icon: Copy,
                  disabled: copying,
                  onPress: async () => {
                    setCopying(true);
                    try {
                      // The copy is made from what is saved, so what is on screen is saved first.
                      await saveOpenProject();
                      const source = openProject.value ?? photo.project;
                      const copy = source && (await copyProject(source));
                      // The editor stays on this photo; the copy is in the project list with the edits as they are now.
                      if (copy) Alert.alert('Copy saved', `"${copy.name}" is in your projects with the edits so far. You are still editing the original.`);
                    } finally {
                      setCopying(false);
                    }
                  },
                },
              ]
            : []),
          { key: 'presets', label: 'Presets', icon: Library, onPress: () => setDialog('presets') },
          { key: 'info', label: 'Photo information', icon: CircleQuestionMark, onPress: () => setDialog('info') },
          // For when the AI got a face, the hair or a person wrong: everything it found for this photo is found again, for every tool.
          {
            key: 'rescan',
            label: 'Find faces and people again',
            icon: ScanFace,
            disabled: aiWorking,
            onPress: regenerateAiAnalyses,
          },
        ]
      : []),
    ...(__DEV__ ? [{ key: 'developer', label: 'Developer', icon: Bug, onPress: () => setDialog('developer') }] : []),
    ...(photo && hasEdits
      ? [
          {
            key: 'reset',
            label: 'Reset all edits',
            icon: RotateCcw,
            onPress: () =>
              Alert.alert('Reset all edits?', 'The photo goes back to how it was opened, and the history is cleared.', [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Reset',
                  style: 'destructive',
                  // The live view still shows the last tool's result over the photo, so it is taken off with the edits.
                  onPress: () => {
                    editorPreview.hide();
                    resetEdits();
                  },
                },
              ]),
          },
        ]
      : []),
  ];
  const pinned: ToolbarAction[] = buttons.map(button => ({
    key: button.key,
    label: button.label,
    icon: lucideIcon(button.icon),
    onPress: () => {
      button.press().catch(error => {
        warn('plugins', `${button.label} failed:`, error, error instanceof Error ? error.stack : undefined);
        Alert.alert(`${button.label} did not work`, errorMessage(error));
      });
    },
  }));
  // The room the row needs: the close button, then every button with the gap before it (what the screen passes in counts as one).
  const buttonCount = pinned.length + actions.length + (rightActions ? 1 : 0);
  const needed = (buttonCount + 1) * (BUTTON_SIZE + BUTTON_GAP);
  const collapsed = barWidth > 0 && actions.length > 1 && needed > barWidth;

  const iconButton = (action: ToolbarAction) => (
    <Pressable
      key={action.key}
      accessibilityLabel={action.label}
      style={[styles.iconButton, action.disabled && styles.disabled]}
      disabled={action.disabled}
      onPress={action.onPress}
      hitSlop={8}
    >
      <action.icon color={overlayIconColor} size={22} />
    </Pressable>
  );

  return (
    <View
      style={[styles.topBar, { top: 8 }]}
      pointerEvents="box-none"
      onLayout={event => setBarWidth(event.nativeEvent.layout.width)}
    >
      <Pressable style={styles.iconButton} onPress={() => closeRequested.next()} hitSlop={8}>
        <ArrowLeftIcon color={overlayIconColor} size={22} />
      </Pressable>
      {title ? <View style={styles.titleWrap} pointerEvents="none"><Text style={styles.title}>{title}</Text></View> : null}
      <View style={styles.right}>
        {pinned.map(iconButton)}
        {rightActions}
        {collapsed
          ? iconButton({ key: 'more', label: 'More', icon: Ellipsis, onPress: () => setDrawerOpen(true) })
          : actions.map(iconButton)}
      </View>
      <Modal visible={drawerOpen} transparent animationType="fade" onRequestClose={() => setDrawerOpen(false)}>
        <Pressable style={styles.drawerBackdrop} onPress={() => setDrawerOpen(false)} accessibilityLabel="Close">
          {/* A tap in the drawer is the drawer's, not the backdrop's. */}
          <Pressable style={styles.drawer} onPress={() => {}}>
            {actions.map(action => (
              <Pressable
                key={action.key}
                accessibilityRole="button"
                disabled={action.disabled}
                style={[styles.drawerRow, action.disabled && styles.disabled]}
                onPress={() => {
                  setDrawerOpen(false);
                  action.onPress();
                }}
              >
                <action.icon color={colors.textPrimary} size={22} />
                <Text style={styles.drawerLabel}>{action.label}</Text>
              </Pressable>
            ))}
          </Pressable>
        </Pressable>
      </Modal>
      {photo ? <ImageInfoDialog photo={photo} visible={dialog === 'info'} onClose={() => setDialog(null)} /> : null}
      {__DEV__ ? <DeveloperDialog visible={dialog === 'developer'} onClose={() => setDialog(null)} /> : null}
      <PresetDialog visible={dialog === 'presets'} onClose={() => setDialog(null)} />
      {photo ? <ExportDialog
        items={exportItems}
        visible={dialog === 'save'}
        onClose={() => setDialog(null)}
        onSaveImage={saveCurrentPhoto}
      /> : null}
    </View>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    topBar: {
      position: 'absolute',
      zIndex: 10,
      elevation: 10,
      left: 12,
      right: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    titleWrap: { position: 'absolute', left: 48, right: 48, alignItems: 'center' },
    title: { color: '#fff', fontSize: 16, fontWeight: '600' },
    right: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: BUTTON_GAP,
      marginLeft: BUTTON_GAP,
    },
    // The drawer comes in from the right, over a dimmed screen, and lists each action with its name.
    drawerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'flex-end' },
    drawer: { width: '80%', maxWidth: 320, height: '100%', paddingTop: 56, paddingHorizontal: 8, gap: 4, backgroundColor: colors.surface },
    drawerRow: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 12 },
    drawerLabel: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    disabled: { opacity: 0.5 },
    iconButton: {
      width: BUTTON_SIZE,
      height: BUTTON_SIZE,
      borderRadius: BUTTON_SIZE / 2,
      backgroundColor: colors.overlayButton,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}
