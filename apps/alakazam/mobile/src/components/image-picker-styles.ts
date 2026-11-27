import { type useTheme } from '@/src/lib/ui/theme';
import { StyleSheet } from 'react-native';

/** The look the two image choosers share: a dialog with a grid of pictures, one or more of which can be chosen. */
export function createImagePickerStyles(c: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,.6)' },
    dialog: { width: '100%', maxWidth: 480, maxHeight: '78%', alignSelf: 'center', gap: 12, padding: 20, borderRadius: 16, backgroundColor: c.surface },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    title: { color: c.textPrimary, fontSize: 18, fontWeight: '700' },
    cancel: { color: c.textSecondary, fontWeight: '600' },
    browse: { padding: 12, borderRadius: 10, alignItems: 'center', backgroundColor: c.chip },
    browseText: { color: c.accent, fontWeight: '600' },
    grid: { flexGrow: 0 },
    gridRow: { gap: 8, marginBottom: 8 },
    cell: { flex: 1 / 3, aspectRatio: 1, borderRadius: 8, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent', backgroundColor: c.placeholder },
    cellChosen: { borderColor: c.accent },
    thumb: { width: '100%', height: '100%' },
    badge: { position: 'absolute', top: 4, right: 4, minWidth: 20, paddingHorizontal: 5, borderRadius: 10, overflow: 'hidden', textAlign: 'center', color: '#fff', fontSize: 12, fontWeight: '700', backgroundColor: c.accent },
    empty: { color: c.textSecondary, textAlign: 'center', padding: 20 },
    primary: { alignItems: 'center', paddingVertical: 11, borderRadius: 10, backgroundColor: c.accent },
    primaryText: { color: '#fff', fontWeight: '600' },
    disabled: { opacity: 0.4 },
  });
}
