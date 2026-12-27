import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { localNotes } from '../../storage/local-notes';
import type { palettes } from '../../theme/palette';
import { EditorAction } from './editor-action';
import { normalizeFolderName, NoteFolderError } from './note';

export function FolderEditor({ colors, onClose }: {
  colors: typeof palettes.ink;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const id = useRef<string | undefined>(undefined);
  const busy = useRef(false);

  function cancel() {
    if (!busy.current) onClose();
  }

  async function save() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const result = normalizeFolderName(name);
      id.current ??= await localNotes.newId();
      await localNotes.createFolder(id.current, result.name);
      onClose();
    } catch (cause) {
      setError(cause instanceof NoteFolderError ? cause.message : 'Couldn’t save this folder. Try again.');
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
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>New folder</Text>
          <View style={styles.field}>
            <Text style={{ color: colors.text }}>Folder name</Text>
            <TextInput accessibilityLabel="Folder name" value={name} editable={!saving} autoCapitalize="sentences"
              onChangeText={(value) => { setName(value); setError(''); }}
              style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]} />
          </View>
          {error && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
          <View style={styles.actions}>
            <EditorAction label="Cancel" onPress={cancel} colors={colors} disabled={saving} />
            <EditorAction label={saving ? 'Saving folder…' : 'Save folder'} onPress={() => void save()}
              colors={colors} primary disabled={saving} />
          </View>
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
  input: { minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 12, fontSize: 16 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
