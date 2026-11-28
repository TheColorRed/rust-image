import { useTheme } from '@/src/lib/ui/theme';
import { type PickRequest } from '@/src/state/picker-channel';
import { type AskChoiceOptions, type AskTextOptions } from '@/src/state/plugin-dialogs';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

/** The look the two dialogs share, the same as the app's other small dialogs (Photo information). */
function useDialogStyles() {
  const { colors } = useTheme();
  return useMemo(
    () =>
      StyleSheet.create({
        backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.6)' },
        // The width of a phone at most, so on a tablet or a landscape screen the dialog does not stretch across it.
        dialog: { width: '100%', maxWidth: 480, gap: 12, padding: 20, borderRadius: 16, backgroundColor: colors.surface },
        title: { fontSize: 18, fontWeight: '600', color: colors.textPrimary },
        message: { fontSize: 14, color: colors.textSecondary },
        field: {
          fontSize: 16,
          color: colors.textPrimary,
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.border,
        },
        choice: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 10, backgroundColor: colors.chip },
        choiceText: { fontSize: 15, fontWeight: '500', color: colors.textPrimary },
        buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
        cancel: { minWidth: 96, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
        cancelText: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
        button: { minWidth: 96, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, alignItems: 'center', backgroundColor: colors.accent },
        buttonText: { fontSize: 15, fontWeight: '600', color: '#fff' },
        disabled: { opacity: 0.4 },
      }),
    [colors],
  );
}

/** How long after the dialog appears its field is focused, so the dialog's window has focus and the keyboard opens. */
const FOCUS_DELAY_MS = 150;

/** Asks for a line of text (`app.dialogs.text`). The keyboard's go key answers too. */
export function AskTextDialog({ request, onDone }: { request: PickRequest<AskTextOptions, string>; onDone: (result: string | null) => void }) {
  const styles = useDialogStyles();
  const { colors } = useTheme();
  const { title, placeholder, button, value } = request.options;
  const [text, setText] = useState(value ?? '');
  const field = useRef<ComponentRef<typeof TextInput> | null>(null);
  const answer = text.trim();
  const send = () => answer && onDone(answer);
  return (
    // The field is focused once the dialog is on screen, and a moment after: Android shows the keyboard only for a field in a window that has
    // focus, and the dialog's window takes it just after `onShow` (on the Lenovo tablet, focusing in `onShow` itself showed no keyboard).
    // Not `autoFocus`: it focuses the field before the dialog is up, which shows no keyboard, and a field that already has focus is not
    // focused again, so the later focus did nothing either.
    <Modal visible transparent animationType="fade" onRequestClose={() => onDone(null)} onShow={() => void setTimeout(() => field.current?.focus(), FOCUS_DELAY_MS)}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <Text style={styles.title}>{title}</Text>
          <TextInput
            ref={field}
            value={text}
            onChangeText={setText}
            placeholder={placeholder}
            placeholderTextColor={colors.textTertiary}
            returnKeyType="go"
            onSubmitEditing={send}
            style={styles.field}
            accessibilityLabel={title}
          />
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" onPress={() => onDone(null)} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!answer} onPress={send} style={[styles.button, !answer && styles.disabled]}>
              <Text style={styles.buttonText}>{button ?? 'OK'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Offers a few choices (`app.dialogs.choose`); tapping one answers with it. */
export function AskChoiceDialog({ request, onDone }: { request: PickRequest<AskChoiceOptions, number>; onDone: (result: number | null) => void }) {
  const styles = useDialogStyles();
  const { title, message, choices } = request.options;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => onDone(null)}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <Text style={styles.title}>{title}</Text>
          {message ? <Text style={styles.message}>{message}</Text> : null}
          {choices.map((choice, index) => (
            <Pressable key={`${index}-${choice}`} accessibilityRole="button" onPress={() => onDone(index)} style={styles.choice}>
              <Text style={styles.choiceText}>{choice}</Text>
            </Pressable>
          ))}
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" onPress={() => onDone(null)} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
