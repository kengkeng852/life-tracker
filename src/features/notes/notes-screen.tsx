import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { BackHandler, SectionList, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View } from 'react-native';

import { localDateKey } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localNotes } from '../../storage/local-notes';
import { palettes } from '../../theme/palette';
import { useSyncEdit } from '../backup/restore-context';
import { emptyNoteError, normalizeFolderName, NoteFolderError, noteParts, type Note, type NoteFolder } from './note';
import { captureSections, noteDateFields, noteDateFromFields, noteDateLabel, noteDayHeading, noteTime, shortNoteDate, type NoteDateFields } from './note-history';
import { NoteFrame, NotesButton, NotesField, NotesHeading, NotesMessage, NotesPage, NotesRow, notesStyles, NotesTitle, type NotesColors } from './notes-ui';

type Library = { notes: Note[]; folders: NoteFolder[] };
type FolderId = Note['folderId'];
type FolderFilter = FolderId | undefined;
type LibraryPage = 'list' | 'search';
type Detail = { note: Note; from: LibraryPage };
type Draft = {
  detail?: Detail;
  title: string;
  body: string;
  folderId: FolderId;
  dateKey: string;
  createdAt: number;
};
type DraftIssue = { kind: 'retry'; message: string; id?: string } | { kind: 'stale' };
type FolderChoice = { kind: 'draftFolder'; draft: Draft; folderId: FolderId } | { kind: 'move'; detail: Detail; folderId: FolderId };
type Page = { kind: LibraryPage | 'folders' } | { kind: 'date'; from: LibraryPage; fields: NoteDateFields }
  | { kind: 'read' | 'delete'; detail: Detail } | { kind: 'edit'; draft: Draft } | { kind: 'discard'; draft: Draft; issue?: DraftIssue }
  | FolderChoice | { kind: 'folderForm'; from: FolderChoice | { kind: 'folders' }; name: string };

const unknownChange = 'This note changed. Go back and reopen it to see the latest version.';

function folderName(folders: NoteFolder[], id: FolderFilter) {
  if (id === undefined) return 'All notes';
  return folders.find((folder) => folder.id === id)?.name ?? 'No folder';
}

function folderAccessibilityName(folder: NoteFolder) {
  return folder.name.toLowerCase() === 'no folder' ? 'Folder named ' + folder.name : folder.name;
}

function noteTitle(note: Note) {
  return noteParts(note.text).title.trim() || 'Untitled note';
}

export function NotesScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const largerText = fontScale > 1.3 || (width > 0 && width < 348);
  const today = useToday();
  const todayKey = localDateKey(today);
  const [library, setLibrary] = useState<Library | 'error' | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadedRevision, setLoadedRevision] = useState(-1);
  const [page, setPage] = useState<Page>({ kind: 'list' });
  const [filter, setFilter] = useState<FolderFilter>();
  const [query, setQuery] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ note: Note; retry: boolean; unavailable: boolean } | null>(null);
  const [savedMessage, setSavedMessage] = useState('');
  const [error, setError] = useState('');
  const [duplicate, setDuplicate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checkingDeletion, setCheckingDeletion] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const busy = useRef(false);
  const pendingId = useRef<string | undefined>(undefined);
  useSyncEdit('notes', saving || page.kind === 'edit' || page.kind === 'discard' || page.kind === 'draftFolder' ||
    page.kind === 'move' || page.kind === 'delete' || page.kind === 'folderForm');

  const notes = library && library !== 'error' ? library.notes : [];
  const folders = library && library !== 'error' ? library.folders : [];
  const folderNotes = filter === undefined ? notes : notes.filter((note) => note.folderId === filter);
  const search = query.trim().toLowerCase();
  const matchingText = search ? folderNotes.filter((note) => note.dateKey.includes(search) || note.text.toLowerCase().includes(search)) : folderNotes;
  const results = date ? matchingText.filter((note) => note.dateKey === date) : matchingText;

  useFocusEffect(useCallback(() => {
    let current = true;
    function update(result: Library | 'error') {
      if (current) {
        setLibrary(result);
        setLoadedRevision(revision);
      }
    }
    void Promise.all([localNotes.list(), localNotes.listFolders()]).then(
      ([notes, folders]) => update({ notes, folders }),
      () => update('error'),
    );
    return () => { current = false; };
  }, [revision]));

  const refresh = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  const go = useCallback((next: Page) => {
    setPage(next);
    setError('');
    setDuplicate(false);
    setRetrying(false);
    setBlocked(false);
    pendingId.current = undefined;
  }, [setError]);

  function openDraft(detail?: Detail) {
    const now = new Date();
    const capture = detail?.note ?? { dateKey: localDateKey(now), createdAt: now.getTime() };
    go({ kind: 'edit', draft: {
      detail, ...noteParts(detail?.note.text ?? ''), folderId: detail ? detail.note.folderId : filter ?? null,
      dateKey: capture.dateKey, createdAt: capture.createdAt,
    } });
  }

  const closeDraft = useCallback((draft: Draft, needsReload: boolean) => {
    if (needsReload) {
      refresh();
      go({ kind: draft.detail?.from ?? 'list' });
    } else {
      go(draft.detail ? { kind: 'read', detail: draft.detail } : { kind: 'list' });
    }
  }, [go, refresh]);

  const recordDeletion = useCallback((note: Note) => {
    setReceipt({ note, retry: false, unavailable: false });
    setSavedMessage('');
    setLibrary((current) => current && current !== 'error' ? {
      ...current, notes: current.notes.filter((row) => row.id !== note.id),
    } : current);
    go({ kind: 'list' });
    refresh();
  }, [go, refresh, setReceipt]);

  const reconcileDeletion = useCallback(async (detail: Detail) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setCheckingDeletion(true);
    setError('');
    try {
      const notes = await localNotes.list();
      const existing = notes.find((note) => note.id === detail.note.id);
      if (existing) {
        setLibrary((current) => current && current !== 'error' ? { ...current, notes } : current);
        go({ kind: 'read', detail: { ...detail, note: existing } });
      } else {
        recordDeletion(detail.note);
      }
    } catch {
      setError('Couldn’t check whether this note was deleted. Try Cancel again or retry deletion.');
    } finally {
      busy.current = false;
      setCheckingDeletion(false);
      setSaving(false);
    }
  }, [go, recordDeletion, setError]);

  const back = useCallback(() => {
    if (busy.current) return true;
    switch (page.kind) {
      case 'list': return false;
      case 'folders':
      case 'search': go({ kind: 'list' }); break;
      case 'date': go({ kind: page.from }); break;
      case 'read': go({ kind: page.detail.from }); break;
      case 'delete':
        if (retrying) {
          void reconcileDeletion(page.detail);
          break;
        }
        if (!blocked) {
          go({ kind: 'read', detail: page.detail });
          break;
        }
        refresh();
        go({ kind: page.detail.from });
        break;
      case 'move':
        if (retrying || blocked) {
          refresh();
          go({ kind: page.detail.from });
        } else {
          go({ kind: 'read', detail: page.detail });
        }
        break;
      case 'edit': {
        const { draft } = page;
        const original = noteParts(draft.detail?.note.text ?? '');
        if (draft.title !== original.title || draft.body !== original.body ||
          draft.folderId !== (draft.detail ? draft.detail.note.folderId : filter ?? null)) {
          const issue = retrying ? { kind: 'retry', message: error, id: pendingId.current } as const :
            blocked ? { kind: 'stale' } as const : undefined;
          go({ kind: 'discard', draft, issue });
        } else {
          closeDraft(draft, retrying || blocked);
        }
        break;
      }
      case 'discard':
        go({ kind: 'edit', draft: page.draft });
        if (page.issue?.kind === 'stale') {
          setBlocked(true);
          setError(unknownChange);
        } else if (page.issue?.kind === 'retry') {
          pendingId.current = page.issue.id;
          setRetrying(true);
          setError(page.issue.message);
        }
        break;
      case 'draftFolder': go({ kind: 'edit', draft: page.draft }); break;
      case 'folderForm':
        if (pendingId.current) refresh();
        go(page.from);
        break;
    }
    return true;
  }, [blocked, closeDraft, error, filter, go, page, reconcileDeletion, refresh, retrying, setError]);

  useFocusEffect(useCallback(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', back);
    return () => listener.remove();
  }, [back]));

  async function write(action: () => Promise<void>, failure: string, onFailure?: (reason: unknown) => void) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      if (onFailure) onFailure(reason);
      else {
        setRetrying(true);
        setError(failure);
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function reportConflict() {
    setRetrying(false);
    setBlocked(true);
    setError(unknownChange);
    refresh();
  }

  function saveNote(draft: Draft) {
    const original = draft.detail?.note;
    const parts = noteParts(original?.text ?? '');
    const text = original && parts.title === draft.title && parts.body === draft.body ? original.text :
      (draft.body ? draft.title + '\n' + draft.body : draft.title).trim();
    if (!text.trim()) {
      setError(emptyNoteError);
      return;
    }
    void write(async () => {
      if (original && draft.detail) {
        if (!await localNotes.updateMatching(original, text, draft.folderId, retrying)) {
          reportConflict();
          return;
        }
        go({ kind: 'read', detail: { ...draft.detail, note: { ...original, text, folderId: draft.folderId } } });
      } else {
        pendingId.current ??= await localNotes.newId();
        await localNotes.create({ id: pendingId.current, text, folderId: draft.folderId, dateKey: draft.dateKey, createdAt: draft.createdAt });
        go({ kind: 'list' });
      }
      refresh();
    }, 'Couldn’t save this note. Try again.');
  }

  function moveNote(detail: Detail, folderId: FolderId) {
    const { note } = detail;
    void write(async () => {
      if (!await localNotes.updateMatching(note, note.text, folderId, retrying)) {
        reportConflict();
        return;
      }
      go({ kind: 'read', detail: { ...detail, note: { ...note, folderId } } });
      refresh();
    }, 'Couldn’t move this note. Try again.');
  }

  function deleteNote(note: Note) {
    void write(async () => {
      if (!await localNotes.removeMatching(note, retrying)) {
        reportConflict();
        return;
      }
      recordDeletion(note);
    }, 'Couldn’t delete this note. Try again.');
  }

  function undoDelete(current: NonNullable<typeof receipt>) {
    void write(async () => {
      if (!await localNotes.restoreDeleted(current.note, current.retry)) {
        setReceipt({ ...current, unavailable: true });
        setError('This note ID is already in use. The deletion can no longer be undone here.');
      } else {
        setReceipt(null);
        setSavedMessage('Note restored');
      }
      refresh();
    }, '', () => {
      setReceipt({ ...current, retry: true });
      setError('Couldn’t confirm the undo. Try again.');
    });
  }

  function saveFolder(form: Extract<Page, { kind: 'folderForm' }>) {
    const failure = 'Couldn’t save this folder. Try again.';
    void write(async () => {
      const { name } = normalizeFolderName(form.name);
      const id = pendingId.current ??= await localNotes.newId();
      await localNotes.createFolder(id, name);
      setLibrary((previous) => previous && previous !== 'error' ? {
        ...previous, folders: [...previous.folders.filter((folder) => folder.id !== id), { id, name }],
      } : previous);
      go(form.from.kind === 'folders' ? form.from : { ...form.from, folderId: id });
      refresh();
    }, failure, (reason) => {
      setDuplicate(reason instanceof NoteFolderError && reason.duplicate);
      setError(reason instanceof NoteFolderError ? reason.message : failure);
    });
  }

  function openNote(note: Note, from: LibraryPage) {
    go({ kind: 'read', detail: { note, from } });
  }

  function openDate(from: LibraryPage) {
    go({ kind: 'date', from, fields: noteDateFields(date) });
  }

  function clearFilters(to: LibraryPage) {
    setDate(null);
    setQuery('');
    go({ kind: to });
  }

  const backButton = () => { back(); };
  const errorMessage = error ? <NotesMessage colors={colors} alert>{error}</NotesMessage> : null;

  if (page.kind === 'folders') {
    const counts = new Map<FolderId, number>();
    for (const note of notes) counts.set(note.folderId, (counts.get(note.folderId) ?? 0) + 1);
    function selectFolder(id: FolderFilter) {
      setFilter(id);
      go({ kind: 'list' });
    }
    return <NotesPage colors={colors} action={<NotesButton colors={colors} primary
      onPress={() => go({ kind: 'folderForm', from: { kind: 'folders' }, name: '' })}>New folder</NotesButton>}>
      <NotesTitle colors={colors} title="Folders" back={backButton}
        right={<NotesButton colors={colors} onPress={backButton}>Done</NotesButton>} />
      <NotesRow colors={colors} label="All notes" value={String(notes.length)} hint={noteCount(notes.length)} onPress={() => selectFolder(undefined)} />
      <NotesRow colors={colors} label="No folder" value={String(counts.get(null) ?? 0)} hint={noteCount(counts.get(null) ?? 0)} onPress={() => selectFolder(null)} />
      {folders.map((folder) => <NotesRow key={folder.id} colors={colors} label={folder.name}
        accessibilityLabel={folderAccessibilityName(folder)} value={String(counts.get(folder.id) ?? 0)}
        hint={noteCount(counts.get(folder.id) ?? 0)} onPress={() => selectFolder(folder.id)} />)}
    </NotesPage>;
  }

  if (page.kind === 'folderForm') {
    return <NotesPage colors={colors} action={<NotesButton colors={colors} primary disabled={saving} onPress={() => saveFolder(page)}>
      {saving ? 'Saving folder…' : duplicate ? 'Rename folder' : 'Save folder'}
    </NotesButton>}>
      <NotesTitle colors={colors} title="New folder" back={backButton}
        right={<NotesButton colors={colors} disabled={saving} onPress={backButton}>Cancel</NotesButton>} />
      <NotesField colors={colors} label="Folder name" placeholder="Name" value={page.name} editable={!saving} autoCapitalize="sentences"
        onChangeText={(name) => { setPage({ ...page, name }); setError(''); }} />
      {duplicate && <NotesHeading colors={colors}>Name already in use</NotesHeading>}
      {errorMessage}
    </NotesPage>;
  }

  if (page.kind === 'search') {
    const empty = results.length === 0;
    const clear = empty && Boolean(search || date);
    const next = () => {
      if (clear) clearFilters('search');
      else if (results.length === 1) openNote(results[0], 'search');
      else go({ kind: 'list' });
    };
    return <NotesResults key="search" colors={colors} results={results}
      action={<NotesButton colors={colors} primary disabled={empty && !clear} onPress={next}>
        {clear ? 'Clear filters' : results.length === 1 ? 'Show note' : 'Show results'}
      </NotesButton>}
      header={<>
        <NotesTitle colors={colors} title="Search notes" back={backButton}
          right={<NotesButton colors={colors} onPress={() => clearFilters('search')}>Clear</NotesButton>} />
        <NotesField colors={colors} label="Search" value={query} onChangeText={setQuery}
          placeholder="Find text or date" autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
        <NotesRow colors={colors} label="Date" value={date ? noteDateLabel(date, shortNoteDate) : 'Any date'}
          accessibilityLabel="Filter by date" onPress={() => openDate('search')} />
        {filter !== undefined && <NotesMessage colors={colors}>{folderName(folders, filter)}</NotesMessage>}
        <NotesHeading colors={colors} live>{empty ? 'No matches' : `${results.length} ${results.length === 1 ? 'result' : 'results'}`}</NotesHeading>
        {empty && <NotesMessage colors={colors}>Try another word or remove the date.</NotesMessage>}
      </>}
      renderNote={(note) => <NoteListRow colors={colors} note={note} onPress={() => openNote(note, 'search')}
        value={noteDateLabel(note.dateKey, shortNoteDate)} />} />;
  }

  if (page.kind === 'date') {
    const selectedDate = noteDateFromFields(page.fields);
    const matches = selectedDate ? matchingText.filter((note) => note.dateKey === selectedDate) : [];
    function apply(open?: Note) {
      if (selectedDate === undefined || page.kind !== 'date') {
        setError('Enter a valid day, month and four-digit year.');
        return;
      }
      setDate(selectedDate);
      if (open) openNote(open, page.from);
      else go({ kind: page.from });
    }
    return <NotesResults key="date" colors={colors} results={matches}
      action={<NotesButton colors={colors} primary onPress={() => apply()}>Show results</NotesButton>}
      header={<>
        <NotesTitle colors={colors} title="Filter by date" back={backButton} right={
          <NotesButton colors={colors} onPress={() => { setPage({ ...page, fields: noteDateFields(null) }); setError(''); }}>Clear</NotesButton>
        } />
        {([
          { label: 'Day', key: 'day', placeholder: '1–31', keyboardType: 'number-pad' },
          { label: 'Month', key: 'month', placeholder: 'Name or 1–12', keyboardType: 'default' },
          { label: 'Year', key: 'year', placeholder: 'YYYY', keyboardType: 'number-pad' },
        ] as const).map(({ label, key, placeholder, keyboardType }) => <NotesField key={key} colors={colors} label={label}
          value={page.fields[key]} placeholder={placeholder} keyboardType={keyboardType} autoCorrect={false}
          onChangeText={(value) => { setPage({ ...page, fields: { ...page.fields, [key]: value } }); setError(''); }} />)}
        {errorMessage}
        {selectedDate && <NotesHeading colors={colors} live>
          {`${matches.length} matching ${matches.length === 1 ? 'note' : 'notes'}`}
        </NotesHeading>}
      </>}
      renderNote={(note) => <NotesRow colors={colors} label={noteTitle(note)} value="›"
        accessibilityLabel={'Open ' + noteTitle(note)} onPress={() => apply(note)} />} />;
  }

  if (page.kind === 'read') {
    const { detail } = page;
    const { note } = detail;
    const { body } = noteParts(note.text);
    return <NotesPage colors={colors} action={<NotesButton colors={colors} primary onPress={backButton}>
      {detail.from === 'search' ? 'Back to search' : 'Back to notes'}
    </NotesButton>}>
      <NotesTitle colors={colors} title={noteTitle(note)} back={backButton}
        right={<NotesButton colors={colors} onPress={() => openDraft(detail)}>Edit</NotesButton>} />
      <NotesRow colors={colors} label={noteDateLabel(note.dateKey, { ...shortNoteDate, year: 'numeric' })} value={noteTime(note.createdAt)} />
      <NotesRow colors={colors} label="Folder" value={folderName(folders, note.folderId)} />
      {body && <Text style={[styles.body, { color: colors.muted }]}>{body}</Text>}
      <NotesRow colors={colors} label="Move note" value="›" onPress={() => go({ kind: 'move', detail, folderId: note.folderId })} />
      <NotesRow colors={colors} label="Delete note" value="›" onPress={() => go({ kind: 'delete', detail })} />
    </NotesPage>;
  }

  if (page.kind === 'delete') {
    const { note } = page.detail;
    return <NotesPage colors={colors}
      action={<NotesButton colors={colors} primary label="Confirm delete" disabled={saving || blocked} onPress={() => deleteNote(note)}>
        {checkingDeletion ? 'Checking note…' : saving ? 'Deleting note…' : 'Delete note'}
      </NotesButton>}>
      <NotesTitle colors={colors} title="Delete note?" back={backButton}
        right={<NotesButton colors={colors} onPress={backButton} disabled={saving}>Cancel</NotesButton>} />
      <NotesHeading colors={colors}>{noteTitle(note)}</NotesHeading>
      <NotesMessage colors={colors}>You can undo this after deletion.</NotesMessage>
      {errorMessage}
    </NotesPage>;
  }

  if (page.kind === 'move' || page.kind === 'draftFolder') {
    const title = page.kind === 'move' ? 'Move note' : 'Choose folder';
    const destination = folderName(folders, page.folderId);
    const confirm = () => page.kind === 'move' ? moveNote(page.detail, page.folderId) :
      go({ kind: 'edit', draft: { ...page.draft, folderId: page.folderId } });
    const select = (folderId: FolderId) => setPage({ ...page, folderId });
    const locked = saving || retrying || blocked;
    return <NotesPage colors={colors} action={<NotesButton colors={colors} primary disabled={saving || blocked} onPress={confirm}>
      {saving ? 'Moving note…' : page.kind === 'draftFolder' ? 'Use folder' :
        page.folderId === null ? 'Move out of folder' : 'Move to ' + destination}
    </NotesButton>}>
      <NotesTitle colors={colors} title={title} back={backButton}
        right={<NotesButton colors={colors} onPress={backButton} disabled={saving}>Cancel</NotesButton>} />
      <View accessibilityRole="radiogroup">
        <NotesRow colors={colors} label="No folder" checked={page.folderId === null} value={page.folderId === null ? '✓' : '○'}
          disabled={locked} onPress={() => select(null)} />
        {folders.map((folder) => {
          const checked = folder.id === page.folderId;
          return <NotesRow key={folder.id} colors={colors} label={folder.name} accessibilityLabel={folderAccessibilityName(folder)}
            checked={checked} value={checked ? '✓' : '○'} disabled={locked} onPress={() => select(folder.id)} />;
        })}
      </View>
      <NotesRow colors={colors} label="New folder" value="+" disabled={locked}
        onPress={() => go({ kind: 'folderForm', from: page, name: '' })} />
      {errorMessage}
    </NotesPage>;
  }

  if (page.kind === 'edit' || page.kind === 'discard') {
    const { draft } = page;
    const title = draft.detail ? 'Edit note' : 'New note';
    const cancel = <NotesButton colors={colors} onPress={backButton} disabled={saving}>Cancel</NotesButton>;
    if (page.kind === 'discard') {
      return <NotesPage colors={colors} action={<NotesButton colors={colors} primary onPress={backButton}>Keep writing</NotesButton>}>
        <NotesTitle colors={colors} title={title} back={backButton} right={cancel} />
        <NotesHeading colors={colors}>Discard changes?</NotesHeading>
        <NotesMessage colors={colors}>{page.issue?.kind === 'retry' ? 'The save couldn’t be confirmed. Discard closes the draft and reloads your notes.' :
          page.issue?.kind === 'stale' ? 'Discard closes this draft and reloads your notes.' : 'The text you added has not been saved.'}</NotesMessage>
        <NotesRow colors={colors} label="Discard draft" value="›" onPress={() => closeDraft(draft, Boolean(page.issue))} />
      </NotesPage>;
    }

    const folder = folderName(folders, draft.folderId);
    const onWrite = (key: 'title' | 'body', value: string) => {
      setPage({ ...page, draft: { ...draft, [key]: value } });
      setError('');
    };
    const locked = saving || retrying || blocked;
    return <NotesPage colors={colors}
      action={<NotesButton colors={colors} primary disabled={saving || blocked} onPress={() => saveNote(draft)}>
        {saving ? 'Saving note…' : draft.detail ? 'Save changes' : 'Save note'}
      </NotesButton>}>
      <NotesTitle colors={colors} title={title} back={backButton} right={cancel} />
      <NotesRow colors={colors} label="Folder" value={draft.folderId === null ? 'None' : folder}
        accessibilityLabel={'Folder: ' + folder} disabled={locked}
        onPress={() => go({ kind: 'draftFolder', draft, folderId: draft.folderId })} />
      <TextInput accessibilityLabel="Note" value={draft.title} placeholder="Title" placeholderTextColor={colors.muted}
        editable={!locked} onChangeText={(value) => onWrite('title', value)}
        style={[styles.titleInput, { color: colors.text }]} />
      <TextInput accessibilityLabel="Note body" value={draft.body} placeholder="Write a note…" placeholderTextColor={colors.muted}
        editable={!locked} onChangeText={(value) => onWrite('body', value)} multiline
        style={[styles.body, styles.bodyInput, { color: colors.muted }]} />
      {errorMessage}
    </NotesPage>;
  }

  const filtered = Boolean(search || date);
  return <NoteFrame colors={colors} action={<NotesButton colors={colors} primary disabled={saving} onPress={() => openDraft()}>New note</NotesButton>}>
    <SectionList sections={captureSections(results)} keyExtractor={(note) => note.id} stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled" contentContainerStyle={notesStyles.content}
      ListHeaderComponent={<>
        <NotesTitle colors={colors} title="Notes"
          left={noteDateLabel(todayKey, { weekday: 'short', day: 'numeric', month: 'long' })}
          right={<NotesButton colors={colors} onPress={() => go({ kind: 'folders' })} disabled={!library || library === 'error' || saving}>Folders</NotesButton>} />
        {notes.length > 0 && !receipt && (!largerText || filtered) && <View style={[notesStyles.line, notesStyles.rule, { borderColor: colors.border }]}>
          <NotesButton colors={colors} onPress={() => go({ kind: 'search' })} muted>{search ? 'Search: ' + query.trim() : 'Search notes'}</NotesButton>
          <NotesButton colors={colors} label="Filter by date" onPress={() => openDate('list')} muted>
            {date ? noteDateLabel(date, shortNoteDate) : 'Date'}
          </NotesButton>
        </View>}
        {largerText && notes.length > 0 && !filtered && !receipt &&
          <View style={styles.compactSearch}>
            <NotesButton colors={colors} onPress={() => go({ kind: 'search' })} muted>Search notes</NotesButton>
            <NotesButton colors={colors} label="Filter by date" onPress={() => openDate('list')} muted>Date</NotesButton>
          </View>}
        {filter !== undefined && <NotesMessage colors={colors}>{folderName(folders, filter)}</NotesMessage>}
        {receipt && <>
          <NotesHeading colors={colors} live>Note deleted</NotesHeading>
          <View style={[notesStyles.line, notesStyles.rule, { borderColor: colors.border }]}>
            <Text style={[styles.receiptTitle, { color: colors.text }]}>{noteTitle(receipt.note)}</Text>
            <NotesButton colors={colors} onPress={() => undoDelete(receipt)} disabled={saving || receipt.unavailable}>Undo</NotesButton>
          </View>
          <NotesButton colors={colors} onPress={() => { setReceipt(null); setError(''); if (receipt.retry) refresh(); }} disabled={saving}>Dismiss</NotesButton>
        </>}
        {savedMessage && <NotesMessage colors={colors}>{savedMessage}</NotesMessage>}
        {errorMessage}
        {(library === null || (library === 'error' && loadedRevision !== revision)) &&
          <NotesMessage colors={colors}>Loading notes…</NotesMessage>}
        {library === 'error' && loadedRevision === revision && <>
          <NotesMessage colors={colors} alert>Couldn’t load notes.</NotesMessage>
          <NotesButton colors={colors} onPress={refresh}>Retry loading notes</NotesButton>
        </>}
      </>}
      ListEmptyComponent={library && library !== 'error' ? <>
        <NotesHeading colors={colors}>{filtered ? 'No matches' : notes.length === 0 ? 'No notes yet' : 'No notes in this folder'}</NotesHeading>
        <NotesMessage colors={colors}>{filtered ? 'Try another word or remove the date.' :
          notes.length === 0 ? 'Write a thought and file it later.' : 'Create a note here or choose another folder.'}</NotesMessage>
        {filtered && <NotesButton colors={colors} onPress={() => clearFilters('list')}>Clear filters</NotesButton>}
      </> : undefined}
      renderSectionHeader={({ section }) => <NotesHeading colors={colors}>{noteDayHeading(section.key, today)}</NotesHeading>}
      renderItem={({ item }) => <NoteListRow colors={colors} note={item} disabled={saving} onPress={() => openNote(item, 'list')}
        value={largerText ? '›' : item.dateKey === todayKey ? noteTime(item.createdAt) : noteDateLabel(item.dateKey, shortNoteDate)} />} />
  </NoteFrame>;
}

function noteCount(count: number) {
  return `${count} ${count === 1 ? 'note' : 'notes'}`;
}

function NotesResults({ colors, results, action, header, renderNote }: {
  colors: NotesColors; results: Note[]; action: ReactNode; header: ReactElement; renderNote: (note: Note) => ReactElement;
}) {
  return <NoteFrame colors={colors} action={action}>
    <SectionList sections={[{ key: 'results', data: results }]} keyExtractor={(note) => note.id}
      stickySectionHeadersEnabled={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={notesStyles.content} ListHeaderComponent={header} renderItem={({ item }) => renderNote(item)} />
  </NoteFrame>;
}

function NoteListRow({ colors, note, onPress, value, disabled }: {
  colors: NotesColors; note: Note; onPress: () => void; value: string; disabled?: boolean;
}) {
  const title = noteTitle(note);
  const preview = noteParts(note.text).body.trim().split(/\r?\n/, 1)[0];
  return <>
    <NotesRow colors={colors} label={title} value={value} accessibilityLabel={'Open ' + title} disabled={disabled} onPress={onPress} />
    {preview && <Text numberOfLines={2} style={[styles.preview, { color: colors.muted }]}>{preview}</Text>}
  </>;
}

const styles = StyleSheet.create({
  body: { fontSize: 16, lineHeight: 25, paddingVertical: 12 },
  bodyInput: { minHeight: 144, textAlignVertical: 'top' },
  titleInput: { fontSize: 20, fontWeight: '700', minHeight: 54, paddingVertical: 8 },
  preview: { fontSize: 15, paddingVertical: 10 },
  receiptTitle: { fontSize: 16, flexShrink: 1 },
  compactSearch: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
});
