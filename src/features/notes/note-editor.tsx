import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { localDateKey } from '../../dates/local-date';
import { localNotes } from '../../storage/local-notes';
import type { palettes } from '../../theme/palette';
import { EditorAction } from './editor-action';
import { folderLabel, FolderOptions } from './folder-options';
import { emptyNoteError, type Note, type NoteFolder } from './note';

type Props = {
  note: Note | null;
  folders: NoteFolder[];
  defaultFolderId: string | null;
  colors: typeof palettes.ink;
  onClose: () => void;
};

export function NoteEditor({ note, folders, defaultFolderId, colors, onClose }: Props) {
  const initialText = note?.text ?? '';
  const initialFolderId = note ? note.folderId : defaultFolderId;
  const [text, setText] = useState(initialText);
  const [folderId, setFolderId] = useState(initialFolderId);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [capture] = useState(() => {
    const now = new Date();
    return { dateKey: localDateKey(now), createdAt: now.getTime() };
  });
  const [confirmation, setConfirmation] = useState<'discard' | 'delete' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const draftId = useRef<string | undefined>(undefined);
  const folderName = folderLabel(folders, folderId);

  function cancel() {
    if (busy.current) return;
    if (confirmation) {
      setConfirmation(null);
      setError('');
    } else if (text !== initialText || folderId !== initialFolderId) setConfirmation('discard');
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
        await localNotes.update(note.id, normalized, folderId);
      } else {
        draftId.current ??= await localNotes.newId();
        await localNotes.create({ id: draftId.current, text: normalized, folderId, ...capture });
      }
      onClose();
    } catch {
      setError('Couldn’t save this note. Try again.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function remove() {
    if (!note || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await localNotes.remove(note.id);
      onClose();
    } catch {
      setError('Couldn’t delete this note. Try again.');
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
            {confirmation === 'delete' ? 'Delete this note?' : confirmation === 'discard' ? 'Discard note changes?' : note ? 'Edit note' : 'New note'}
          </Text>
          {confirmation === 'delete' ? (
            <>
              <Text numberOfLines={3} style={{ color: colors.muted }}>{note?.text}</Text>
              {error && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
              <View style={styles.actions}>
                <EditorAction label="Cancel" onPress={cancel} colors={colors} disabled={saving} />
                <EditorAction label={saving ? 'Deleting note…' : 'Confirm delete'} onPress={() => void remove()}
                  colors={colors} primary disabled={saving} />
              </View>
            </>
          ) : confirmation === 'discard' ? (
            <View style={styles.actions}>
              <EditorAction label="Keep editing" onPress={() => setConfirmation(null)} colors={colors} primary />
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
              <View style={styles.field}>
                <Text style={{ color: colors.text }}>Folder (optional)</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={'Folder: ' + folderName}
                  accessibilityState={{ expanded: choosingFolder }} disabled={saving} onPress={() => setChoosingFolder((value) => !value)}
                  style={({ pressed }) => [styles.folder, { borderColor: colors.border, backgroundColor: pressed ? colors.currentDay : colors.surface }]}>
                  <Text style={{ color: colors.text }}>{folderName}</Text>
                </Pressable>
                {choosingFolder && <FolderOptions folders={folders} selected={folderId} colors={colors} disabled={saving}
                  onSelect={(id) => {
                    setFolderId(id ?? null);
                    setChoosingFolder(false);
                    setError('');
                  }} />}
              </View>
              {error && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
              <View style={styles.actions}>
                {note && <EditorAction label="Delete note" onPress={() => { setError(''); setConfirmation('delete'); }}
                  colors={colors} disabled={saving} />}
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
  folder: { minHeight: 44, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 12 },
});
