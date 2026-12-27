import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, SectionList, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { parseLocalDate } from '../../dates/local-date';
import { localNotes } from '../../storage/local-notes';
import { palettes } from '../../theme/palette';
import { EditorAction } from './editor-action';
import { FolderEditor } from './folder-editor';
import { folderLabel, FolderOptions, type FolderFilter } from './folder-options';
import type { Note, NoteFolder } from './note';
import { NoteEditor } from './note-editor';

type Library = { notes: Note[]; folders: NoteFolder[] };
type Panel = { kind: 'note'; note: Note | null } | { kind: 'filter' } | { kind: 'newFolder' };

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
  const [library, setLibrary] = useState<Library | 'error' | null>(null);
  const [revision, setRevision] = useState(0);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [filter, setFilter] = useState<FolderFilter>();
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();
  const folders = library && library !== 'error' ? library.folders : [];
  const filterName = folderLabel(folders, filter);

  useEffect(() => {
    let current = true;
    function update(result: Library | 'error') {
      if (current) setLibrary(result);
    }
    void Promise.all([localNotes.list(), localNotes.listFolders()]).then(
      ([notes, folders]) => update({ notes, folders }),
      () => update('error'),
    );
    return () => { current = false; };
  }, [revision]);

  function refresh() {
    setLibrary(null);
    setRevision((value) => value + 1);
  }

  function closeEditor() {
    setPanel(null);
    refresh();
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Notes</Text>
        <Pressable accessibilityRole="button" onPress={() => setPanel({ kind: 'note', note: null })}
          style={({ pressed }) => [styles.action, styles.newNote, { backgroundColor: colors.text, opacity: pressed ? 0.65 : 1 }]}>
          <Text style={[styles.actionLabel, { color: colors.surface }]}>New note</Text>
        </Pressable>
      </View>
      <TextInput accessibilityLabel="Find notes" value={query} onChangeText={setQuery}
        placeholder="Find text or date (YYYY-MM-DD)" placeholderTextColor={colors.muted}
        autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
        style={[styles.search, { borderColor: colors.border, backgroundColor: colors.surface, color: colors.text }]} />
      <View style={styles.toolbar}>
        <Pressable accessibilityRole="button" accessibilityLabel={'Filter notes: ' + filterName}
          accessibilityState={{ expanded: panel?.kind === 'filter' }} disabled={!library || library === 'error'}
          onPress={() => setPanel({ kind: 'filter' })} style={[styles.action, styles.filter, { borderColor: colors.border }]}>
          <Text style={[styles.actionLabel, { color: colors.text }]}>{filterName} <Text aria-hidden>⌄</Text></Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setPanel({ kind: 'newFolder' })} style={styles.action}>
          <Text style={[styles.actionLabel, { color: colors.text }]}>New folder</Text>
        </Pressable>
      </View>
      {library === null && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Loading notes…</Text>}
      {library === 'error' && (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.text }}>Couldn’t load notes.</Text>
          <Pressable accessibilityRole="button" onPress={refresh} style={styles.action}>
            <Text style={[styles.actionLabel, { color: colors.text }]}>Retry loading notes</Text>
          </Pressable>
        </>
      )}
      {library && library !== 'error' && (
        <SectionList sections={captureSections(library.notes.filter((note) =>
          (filter === undefined || note.folderId === filter)
          && (!search || note.dateKey.includes(search) || note.text.toLowerCase().includes(search))))}
          keyExtractor={(note) => note.id} stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={{ color: colors.muted }}>{
            search ? 'No matching notes' : !library.notes.length ? 'No notes yet' : filter === null ? 'No unfiled notes' : 'No notes in this folder'
          }</Text>}
          renderSectionHeader={({ section }) => (
            <Text accessibilityRole="header" style={[styles.date, { color: colors.muted }]}>{section.title}</Text>
          )}
          renderItem={({ item }) => {
            const title = item.text.split(/\r?\n/, 1)[0].slice(0, 120);
            const folder = folderLabel(folders, item.folderId);
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={'Edit ' + title}
                accessibilityHint={folder}
                onPress={() => setPanel({ kind: 'note', note: item })} style={({ pressed }) => [styles.row, {
                  borderColor: colors.border, backgroundColor: pressed ? colors.currentDay : colors.surface,
                }]}>
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={[styles.preview, { color: colors.text }]}>{title}</Text>
                  <Text style={{ color: colors.muted }}>{folder}</Text>
                </View>
                <Text aria-hidden accessible={false} style={[styles.chevron, { color: colors.muted }]}>›</Text>
              </Pressable>
            );
          }} />
      )}
      {panel?.kind === 'note' && <NoteEditor note={panel.note} folders={folders} defaultFolderId={filter ?? null}
        colors={colors} onClose={closeEditor} />}
      {panel?.kind === 'newFolder' && <FolderEditor colors={colors} onClose={closeEditor} />}
      {panel?.kind === 'filter' && (
        <Modal presentationStyle="pageSheet" onRequestClose={() => setPanel(null)}>
          <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.filterPanel}>
            <View style={styles.header}>
              <Text accessibilityRole="header" style={[styles.filterTitle, { color: colors.text }]}>Filter notes</Text>
              <EditorAction label="Cancel" onPress={() => setPanel(null)} colors={colors} />
            </View>
            <FolderOptions folders={folders} selected={filter} colors={colors} includeAll onSelect={(id) => {
              setFilter(id);
              setPanel(null);
            }} />
          </ScrollView>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 },
  title: { fontSize: 30, fontWeight: '700', flexShrink: 1 },
  search: { minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 10, fontSize: 16, marginBottom: 8 },
  toolbar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 8 },
  action: { minHeight: 44, minWidth: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingVertical: 6 },
  newNote: { borderRadius: 24, paddingHorizontal: 16 },
  filter: { flexShrink: 1, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  filterPanel: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20 },
  filterTitle: { fontSize: 26, fontWeight: '700', flexShrink: 1 },
  actionLabel: { fontSize: 15, fontWeight: '700' },
  list: { paddingBottom: 24 },
  date: { fontSize: 15, fontWeight: '600', marginTop: 12, marginBottom: 6 },
  row: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    columnGap: 12, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8,
  },
  preview: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  rowText: { flex: 1, gap: 3 },
  chevron: { fontSize: 23 },
});
