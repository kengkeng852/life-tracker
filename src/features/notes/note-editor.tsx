import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { localDateKey } from '../../dates/local-date';
import { localNotes } from '../../storage/local-notes';
import type { palettes } from '../../theme/palette';
import { emptyNoteError, type Note } from './note';

type Props = {
  note: Note | null;
  colors: typeof palettes.ink;
  onClose: () => void;
};

function EditorAction({ label, onPress, colors, primary = false, disabled = false }: {
  label: string;
  onPress: () => void;
  colors: typeof palettes.ink;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.action, {
        backgroundColor: primary ? colors.text : colors.surface,
        borderColor: colors.border,
        opacity: pressed || disabled ? 0.65 : 1,
      }]}>
      <Text style={[styles.actionLabel, { color: primary ? colors.surface : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export function NoteEditor({ note, colors, onClose }: Props) {
  const initialText = note?.text ?? '';
  const [text, setText] = useState(initialText);
  const [capture] = useState(() => {
    const now = new Date();
    return { dateKey: localDateKey(now), createdAt: now.getTime() };
  });
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const draftId = useRef<string | undefined>(undefined);

  function cancel() {
    if (busy.current) return;
    if (confirmDiscard) setConfirmDiscard(false);
    else if (text !== initialText) setConfirmDiscard(true);
    else onClose();
  }

  async function save() {
    if (busy.current) return;
    const normalized = text.trim();
    if (!normalized) {
      setError(emptyNoteError);
      return;
    }

    busy.current = true;
    setSaving(true);
    setError('');
    try {
      if (note) {
        await localNotes.update(note.id, normalized);
      } else {
        draftId.current ??= await localNotes.newId();
        await localNotes.create({ id: draftId.current, text: normalized, ...capture });
      }
      onClose();
    } catch {
      setError('Couldn’t save this note. Try again.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={cancel}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {confirmDiscard ? 'Discard note changes?' : note ? 'Edit note' : 'New note'}
          </Text>
          {confirmDiscard ? (
            <View style={styles.actions}>
              <EditorAction label="Keep editing" onPress={() => setConfirmDiscard(false)} colors={colors} primary />
              <EditorAction label="Discard" onPress={onClose} colors={colors} />
            </View>
          ) : (
            <>
              <View style={styles.field}>
                <Text style={{ color: colors.text }}>Note</Text>
                <TextInput accessibilityLabel="Note" value={text} multiline editable={!saving}
                  onChangeText={(value) => { setText(value); setError(''); }}
                  style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]} />
              </View>
              {error && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
              <View style={styles.actions}>
                <EditorAction label="Cancel" onPress={cancel} colors={colors} disabled={saving} />
                <EditorAction label={saving ? 'Saving note…' : 'Save note'} onPress={() => void save()}
                  colors={colors} primary disabled={saving} />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, gap: 16 },
  title: { fontSize: 28, fontWeight: '700' },
  field: { gap: 6 },
  input: { minHeight: 144, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 12, fontSize: 16, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { minHeight: 44, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  actionLabel: { fontSize: 15, fontWeight: '600' },
});
