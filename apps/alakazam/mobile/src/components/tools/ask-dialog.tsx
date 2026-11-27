import { useMemo, useState } from 'react';
import { useObservable } from 'react-rx';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardScrollView, RevealInput } from '@/src/components/keyboard-scroll';
import { FilePicker } from '@/src/components/file-picker';
import { toLocalPath } from '@/src/lib/editor/edit-source';
import type { Ask, AskField, ToolControl } from '@/src/lib/project/edit-sections';
import { toolMessages, toolMessages$ } from '@/src/state/tool-messages';
import { useTheme, type ThemeColors } from '@/src/lib/ui/theme';

export type Answers = Record<string, string | number>;

/** What a field starts as: its own value, the first choice, or nothing. */
const startOf = (field: AskField): string | number | undefined =>
  field.kind === 'number' ? field.value : field.kind === 'choice' ? (field.value ?? field.options[0]) : undefined;

/** The answers that count: text trimmed, numbers kept between their limits, empty answers left out. */
function answersOf(fields: readonly AskField[], given: Answers): Answers {
  const answers: Answers = {};
  for (const field of fields) {
    const value = given[field.name] ?? startOf(field);
    if (field.kind === 'number') {
      const number = Math.round(Number(value));
      answers[field.name] = Number.isFinite(number) ? Math.min(field.max, Math.max(field.min, number)) : field.value;
    } else if (typeof value === 'string' && value.trim()) answers[field.name] = value.trim();
  }
  return answers;
}

/** Whether every field that must be answered is. */
const complete = (fields: readonly AskField[], answers: Answers) =>
  fields.every(field => (field.kind === 'text' && field.optional) || answers[field.name] !== undefined);

/**
 * The dialog of a tool's `ask`: a field for each thing it asks for, and its button, which hands the answers to `onAnswer`. What was
 * answered is kept while the dialog's owner lives, so trying again with a small change does not mean typing it all again.
 */
export function AskDialog({
  title,
  ask,
  visible,
  onClose,
  onAnswer,
}: {
  title: string;
  ask: Ask;
  visible: boolean;
  onClose: () => void;
  onAnswer: (answers: Answers) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [given, setGiven] = useState<Answers>({});
  const set = (name: string, value: string | number) => setGiven(old => ({ ...old, [name]: value }));
  const answers = answersOf(ask.fields, given);
  const ready = complete(ask.fields, answers);
  // The first box opens the keyboard by itself, so a tool that asks for words can be typed into at once.
  const firstText = ask.fields.find(field => field.kind === 'text')?.name;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardScrollView style={styles.backdropFill} contentContainerStyle={styles.backdrop} keyboardShouldPersistTaps="handled">
        <View style={styles.dialog}>
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <Pressable onPress={onClose}>
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
          </View>
          {ask.fields.map(field => (
            <View key={field.name} style={styles.field}>
              {field.label ? <Text style={styles.label}>{field.label}</Text> : null}
              {field.kind === 'text' ? (
                <RevealInput
                  style={[styles.input, styles.text]}
                  value={String(given[field.name] ?? '')}
                  onChangeText={value => set(field.name, value)}
                  placeholder={field.placeholder}
                  placeholderTextColor={colors.textTertiary}
                  autoFocus={field.name === firstText}
                  multiline
                  maxLength={2000}
                />
              ) : field.kind === 'number' ? (
                <RevealInput
                  style={styles.input}
                  value={String(given[field.name] ?? field.value)}
                  onChangeText={value => set(field.name, value.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  maxLength={String(field.max).length}
                />
              ) : field.kind === 'choice' ? (
                <View style={styles.choices}>
                  {field.options.map(option => {
                    const on = answers[field.name] === option;
                    return (
                      <Pressable
                        key={option}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        style={[styles.choice, on && styles.choiceOn]}
                        onPress={() => set(field.name, option)}
                      >
                        <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{option}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <FilePicker
                  variant="inline"
                  title={given[field.name] ? 'Picture chosen' : 'No picture yet'}
                  source="both"
                  multiple={false}
                  onPick={picked => picked[0] && set(field.name, toLocalPath(picked[0].uri))}
                />
              )}
            </View>
          ))}
          <Pressable style={[styles.primary, !ready && styles.disabled]} disabled={!ready} onPress={() => onAnswer(answers)}>
            <Text style={styles.primaryText}>{ask.button}</Text>
          </Pressable>
        </View>
      </KeyboardScrollView>
    </Modal>
  );
}

/**
 * The row under an `area` or `photo` tool: the hint (or what the tool last said), and the button, which runs the tool, or first opens
 * the dialog of its `ask`. The dialog is kept while the tool is open, so what was answered is still there the next time.
 */
export function AskPanel({ control, hint, button, ask, enabled }: { control: ToolControl; hint: string; button: string; ask?: Ask; enabled: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const messages = useObservable(toolMessages$, toolMessages.value);
  const [asking, setAsking] = useState(false);
  const said = messages[control.key];
  const apply = (answers: Answers) => {
    setAsking(false);
    control.onApply?.(answers);
  };
  return (
    <View style={styles.row}>
      <Text style={[styles.hint, said ? styles.message : null]}>{said ?? hint}</Text>
      <Pressable style={[styles.button, !enabled && styles.disabled]} disabled={!enabled} onPress={ask ? () => setAsking(true) : () => apply({})}>
        <Text style={styles.primaryText}>{button}</Text>
      </Pressable>
      {ask ? <AskDialog title={control.label} ask={ask} visible={asking} onClose={() => setAsking(false)} onAnswer={apply} /> : null}
    </View>
  );
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    backdropFill: { flex: 1, backgroundColor: 'rgba(0,0,0,.6)' },
    backdrop: { flexGrow: 1, justifyContent: 'center', padding: 24 },
    dialog: { width: '100%', maxWidth: 480, alignSelf: 'center', gap: 14, padding: 20, borderRadius: 16, backgroundColor: colors.surface },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    title: { color: colors.textPrimary, fontSize: 18, fontWeight: '700' },
    cancel: { color: colors.textSecondary, fontWeight: '600' },
    field: { gap: 6 },
    label: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      color: colors.textPrimary,
      fontSize: 15,
    },
    text: { minHeight: 72, textAlignVertical: 'top' },
    choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    choice: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: colors.textSecondary },
    choiceOn: { backgroundColor: colors.accent, borderColor: colors.accent },
    choiceText: { color: colors.textPrimary, fontSize: 13, fontWeight: '600' },
    choiceTextOn: { color: '#fff' },
    primary: { alignItems: 'center', paddingVertical: 11, borderRadius: 10, backgroundColor: colors.accent },
    primaryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
    disabled: { opacity: 0.45 },
    row: { alignItems: 'center', gap: 8, paddingHorizontal: 16 },
    hint: { alignSelf: 'stretch', color: colors.textSecondary, fontSize: 12 },
    message: { color: colors.danger, fontWeight: '600' },
    button: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 18, backgroundColor: colors.accent },
  });
}
