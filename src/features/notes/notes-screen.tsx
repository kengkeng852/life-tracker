import { useEffect, useState } from 'react';
import { Pressable, SectionList, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { parseLocalDate } from '../../dates/local-date';
import { localNotes } from '../../storage/local-notes';
import { palettes } from '../../theme/palette';
import type { Note } from './note';
import { NoteEditor } from './note-editor';

function captureDateLabel(dateKey: string) {
  return parseLocalDate(dateKey)?.toLocaleDateString(undefined, {
    weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
  }) ?? dateKey;
}

function captureSections(notes: Note[]) {
  const days = new Map<string, Note[]>();
  for (const note of notes) {
    const day = days.get(note.dateKey);
    if (day) day.push(note);
    else days.set(note.dateKey, [note]);
  }
  return [...days].map(([key, data]) => ({ key, title: captureDateLabel(key), data }));
}

export function NotesScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const [notes, setNotes] = useState<Note[] | 'error' | null>(null);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<{ note: Note | null } | null>(null);

  useEffect(() => {
    let current = true;
    function update(result: Note[] | 'error') {
      if (current) setNotes(result);
    }
    void localNotes.list().then(update, () => update('error'));
    return () => { current = false; };
  }, [revision]);

  function refresh() {
    setNotes(null);
    setRevision((value) => value + 1);
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Notes</Text>
        <Pressable accessibilityRole="button" onPress={() => setEditing({ note: null })}
          style={({ pressed }) => [styles.action, styles.newNote, { backgroundColor: colors.text, opacity: pressed ? 0.65 : 1 }]}>
          <Text style={[styles.actionLabel, { color: colors.surface }]}>New note</Text>
        </Pressable>
      </View>
      {notes === null && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Loading notes…</Text>}
      {notes === 'error' && (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.text }}>Couldn’t load notes.</Text>
          <Pressable accessibilityRole="button" onPress={refresh} style={styles.action}>
            <Text style={[styles.actionLabel, { color: colors.text }]}>Retry loading notes</Text>
          </Pressable>
        </>
      )}
      {Array.isArray(notes) && (
        <SectionList sections={captureSections(notes)} keyExtractor={(note) => note.id} stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={{ color: colors.muted }}>No notes yet</Text>}
          renderSectionHeader={({ section }) => (
            <Text accessibilityRole="header" style={[styles.date, { color: colors.muted }]}>{section.title}</Text>
          )}
          renderItem={({ item }) => {
            const title = item.text.split(/\r?\n/, 1)[0].slice(0, 120);
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={'Edit ' + title}
                onPress={() => setEditing({ note: item })} style={({ pressed }) => [styles.row, {
                  borderColor: colors.border, backgroundColor: pressed ? colors.currentDay : colors.surface,
                }]}>
                <Text numberOfLines={1} style={[styles.preview, { color: colors.text }]}>{title}</Text>
                <Text aria-hidden accessible={false} style={[styles.chevron, { color: colors.muted }]}>›</Text>
              </Pressable>
            );
          }} />
      )}
      {editing && <NoteEditor note={editing.note} colors={colors} onClose={() => {
        setEditing(null);
        refresh();
      }} />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 },
  title: { fontSize: 30, fontWeight: '700', flexShrink: 1 },
  action: { minHeight: 44, minWidth: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingVertical: 6 },
  newNote: { borderRadius: 24, paddingHorizontal: 16 },
  actionLabel: { fontSize: 15, fontWeight: '700' },
  list: { paddingBottom: 24 },
  date: { fontSize: 15, fontWeight: '600', marginTop: 12, marginBottom: 6 },
  row: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    columnGap: 12, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8,
  },
  preview: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  chevron: { fontSize: 23 },
});
