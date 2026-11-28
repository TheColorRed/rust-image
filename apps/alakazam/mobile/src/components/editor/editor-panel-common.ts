// What the editor panel and its controls share: their look, and which control is open.

import { findSection, type EditControl, leafControls } from '@/src/lib/project/edit-sections';
import { THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH } from '@/src/lib/editor/editor-thumbnails';
import { useTheme } from '@/src/lib/ui/theme';
import { activeSectionKey, activeSectionKey$, focusedControlKey, focusedControlKey$ } from '@/src/state/edits';
import { StyleSheet } from 'react-native';
import { useObservable } from 'react-rx';

export const pluginIdForControls = (controls: readonly EditControl[]): string | undefined => {
  const plugins = new Set(
    controls.flatMap(control => leafControls([control]).flatMap(leaf => (leaf.pluginId ? [leaf.pluginId] : []))),
  );
  return plugins.size === 1 ? [...plugins][0] : undefined;
};

/** The control that is open in the active section, or undefined. */
export function useFocusedControl() {
  const sectionKey = useObservable(activeSectionKey$, activeSectionKey.value);
  const key = useObservable(focusedControlKey$, focusedControlKey.value);
  return key ? leafControls(findSection(sectionKey).controls).find(control => control.key === key) : undefined;
}

export function createStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    panel: { backgroundColor: colors.surface, paddingTop: 10 },
    // Three parts in a row: the trail on the left and the clear buttons on the right share what is left after undo and redo, equally, so undo and
    // redo stay in the middle and nothing is laid over them on a narrow screen. A long trail is cut short inside its share.
    history: { height: 36, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 12 },
    historyButtons: { flexDirection: 'row', alignItems: 'center', gap: 24 },
    historyButton: { padding: 6 },
    breadcrumbs: { flex: 1, flexBasis: 0, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
    // A crumb gives up its width before the buttons do, and its text ends in "…".
    crumbItem: { flexShrink: 1, minWidth: 0 },
    backGap: { marginRight: 10, flexShrink: 0 },
    clearButtons: { flex: 1, flexBasis: 0, minWidth: 0, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8 },
    crumb: { color: colors.textTertiary, fontSize: 12 },
    crumbCurrent: { color: colors.textPrimary, fontSize: 12, fontWeight: '600' },
    controls: { justifyContent: 'center' },
    fixedControls: { height: 96 },
    // An open slider control is as tall as its sliders, so several of them do not spill over the buttons above and the tabs below.
    sliderControls: { minHeight: 96 },
    thumbnailControls: { height: THUMBNAIL_HEIGHT + 16 },
    chipRow: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: colors.chip },
    chipApplied: { backgroundColor: colors.accent },
    chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '500' },
    chipTextApplied: { color: '#fff', fontWeight: '700' },
    thumbnailRow: { paddingHorizontal: 16, gap: 12, alignItems: 'center' },
    thumbnailButton: { alignItems: 'center', width: THUMBNAIL_WIDTH },
    thumbnailImage: {
      width: THUMBNAIL_WIDTH,
      height: THUMBNAIL_HEIGHT,
      borderRadius: 8,
      borderWidth: 2,
      borderColor: 'transparent',
    },
    thumbnailApplied: { borderColor: colors.accent },
    thumbnailCanvas: { flex: 1 },
    iconCard: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 6, backgroundColor: colors.chip },
    iconCardLabel: { color: colors.textPrimary, fontSize: 12, fontWeight: '600' },
    thumbnailPlaceholder: { color: colors.textSecondary, textAlign: 'center', margin: 'auto' },
    sliderPanel: { paddingHorizontal: 12 },
    sliderStack: { gap: 4 },
    swatchRow: { gap: 8, paddingVertical: 6, paddingHorizontal: 4 },
    swatch: { alignItems: 'center', gap: 4, width: 64 },
    swatchDot: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: colors.textTertiary },
    swatchChosen: { borderWidth: 3, borderColor: colors.accent },
    swatchLabel: { color: colors.textSecondary, fontSize: 11, fontWeight: '500', textAlign: 'center' },
    swatchLabelChosen: { color: colors.textPrimary, fontWeight: '700' },
    sliderPills: { flexDirection: 'row', gap: 8, paddingVertical: 6 },
    sliderPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 14,
      backgroundColor: colors.chip,
    },
    sliderPillOpen: { backgroundColor: colors.accent },
    sliderPillText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    sliderPillTextOpen: { color: '#fff' },
    sliderPillDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
    sliderPillDotOpen: { backgroundColor: '#fff' },
    sliderPillSwatch: { width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.textTertiary },
    sliderHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    sliderHeaderSpacer: { flex: 1 },
    // Same side margin as the slider track, so the tan bar also stays clear of the screen edge.
    sliderTrack: { height: 40, marginHorizontal: 20, justifyContent: 'center' },
    backChip: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.chip,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sections: { paddingHorizontal: 16, gap: 8, paddingVertical: 10 },
    sectionTab: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18 },
    sectionTabActive: { backgroundColor: colors.textPrimary },
    sectionText: { color: colors.textSecondary, fontSize: 14, fontWeight: '600' },
    sectionTextActive: { color: colors.background },
  });
}
