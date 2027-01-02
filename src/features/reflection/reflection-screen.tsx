import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { controls, layout, typography } from '../../theme/foundations';
import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localReflection } from '../../storage/local-reflection';
import { palettes } from '../../theme/palette';
import { useSyncEdit } from '../backup/restore-context';
import { moodLabels, moods, type Mood } from './mood';
import { reflectionTextLimit, type Reflection } from './reflection';

const dateFormat: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };

type Change = { kind: 'mood'; mood: Mood } | { kind: 'text'; text: string | null } | { kind: 'delete' };
type Panel = 'edit' | 'discard' | 'delete' | null;

function ReflectionAction({ label, onPress, colors, disabled = false, primary = false }: {
  label: string;
  onPress: () => void;
  colors: typeof palettes.ink;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.action, primary && controls.primary, {
        borderColor: colors.border, backgroundColor: primary ? colors.text : pressed ? colors.currentDay : colors.surface,
        opacity: disabled || (primary && pressed) ? 0.65 : 1,
      }]}>
      <Text style={[styles.actionLabel, primary && typography.primary, { color: primary ? colors.surface : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export function ReflectionScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const today = useToday();
  const todayKey = localDateKey(today);
  const [dateKey, setDateKey] = useState(todayKey);
  const date = parseLocalDate(dateKey);
  const dateLabel = date?.toLocaleDateString(undefined, dateFormat) ?? dateKey;
  const [day, setDay] = useState<Reflection | null | 'loading' | 'error'>('loading');
  const entry = typeof day === 'string' ? null : day;
  const [revision, setRevision] = useState(0);
  const [operation, setOperation] = useState<'save' | 'reload' | null>(null);
  const [failed, setFailed] = useState<Change | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [draft, setDraft] = useState('');
  useSyncEdit('reflections', panel !== null || operation !== null || failed !== null);
  const writing = useRef(false);
  const saving = operation === 'save';
  const busy = operation !== null;
  const moodChangePending = failed?.kind === 'mood';

  useEffect(() => {
    let current = true;
    function update(value: typeof day) {
      if (current) setDay(value);
    }
    void localReflection.read(dateKey).then(update, () => update('error'));
    return () => { current = false; };
  }, [dateKey, revision]);

  function selectDate(next: string) {
    if (writing.current || next === dateKey) return;
    setDay('loading');
    setFailed(null);
    setDateKey(next);
  }

  function moveDay(offset: number) {
    if (date) selectDate(localDateKey(shiftLocalDay(date, offset)));
  }

  function retryRead() {
    setDay('loading');
    setRevision((value) => value + 1);
  }

  function closePanel() {
    if (writing.current) return;
    if (failed?.kind === 'text' || failed?.kind === 'delete') {
      setFailed(null);
      retryRead();
    }
    setPanel(null);
  }

  function cancelEdit() {
    if (draft !== (entry?.text ?? '')) setPanel('discard');
    else closePanel();
  }

  async function reloadMood() {
    if (writing.current) return;
    writing.current = true;
    setOperation('reload');
    try {
      const saved = await localReflection.read(dateKey);
      setDay(saved);
      setFailed(null);
    } catch {
      // The previous write is still unconfirmed. Keep both recovery actions available.
    } finally {
      writing.current = false;
      setOperation(null);
    }
  }

  async function save(change: Change) {
    if (writing.current) return;
    if (failed?.kind === 'mood' && (change.kind !== 'mood' || change.mood !== failed.mood)) return;
    if (change.kind === 'mood' && change.mood === entry?.mood && failed?.kind !== 'mood') return;
    writing.current = true;
    setOperation('save');
    setFailed(null);
    try {
      let saved: Reflection | null;
      try {
        if (change.kind === 'mood') {
          await localReflection.saveMood(dateKey, change.mood);
          saved = { mood: change.mood, text: entry?.text ?? null };
        } else if (change.kind === 'text' && entry) {
          await localReflection.saveText(dateKey, change.text ?? '');
          saved = { ...entry, text: change.text };
        } else if (change.kind === 'delete') {
          await localReflection.remove(dateKey);
          saved = null;
        } else {
          return;
        }
      } catch (error) {
        // A native write can succeed even if its acknowledgement was lost.
        saved = await localReflection.read(dateKey);
        const confirmed = change.kind === 'mood' ? saved?.mood === change.mood
          : change.kind === 'text' ? saved?.text === change.text : saved === null;
        if (!confirmed) throw error;
      }
      setDay(saved);
      setPanel(null);
    } catch {
      setFailed(change);
    } finally {
      writing.current = false;
      setOperation(null);
    }
  }

  if (panel) {
    return (
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={[styles.content, styles.editor]} keyboardShouldPersistTaps="handled">
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {panel === 'delete' ? 'Delete this day’s entry?' : panel === 'discard' ? 'Discard reflection changes?' : 'Edit reflection'}
          </Text>
          <Text style={[styles.date, { color: colors.text }]}>{dateLabel}</Text>
          {panel === 'edit' && (
            <>
              <Text style={{ color: colors.text }}>Reflection (optional)</Text>
              <TextInput accessibilityLabel="Reflection (optional)" value={draft} onChangeText={setDraft}
                editable={!saving} multiline maxLength={reflectionTextLimit}
                style={[styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]} />
              {failed?.kind === 'text' && (
                <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not confirm the reflection was saved. Try again.</Text>
              )}
              <View style={styles.actions}>
                <ReflectionAction label="Cancel" onPress={cancelEdit} colors={colors} disabled={saving} />
                <ReflectionAction label={saving ? 'Saving reflection…' : 'Save reflection'} primary colors={colors} disabled={saving}
                  onPress={() => void save({ kind: 'text', text: draft.trim() || null })} />
              </View>
            </>
          )}
          {panel === 'discard' && (
            <View style={styles.actions}>
              <ReflectionAction label="Keep editing" onPress={() => setPanel('edit')} colors={colors} primary />
              <ReflectionAction label="Discard" onPress={closePanel} colors={colors} />
            </View>
          )}
          {panel === 'delete' && (
            <>
              <Text style={{ color: colors.muted }}>Delete the mood and any reflection saved for this date.</Text>
              {failed?.kind === 'delete' && (
                <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not confirm deletion. Try again.</Text>
              )}
              <View style={styles.actions}>
                <ReflectionAction label="Cancel" onPress={closePanel} colors={colors} disabled={saving} />
                <ReflectionAction label={saving ? 'Deleting entry…' : 'Confirm delete'} onPress={() => void save({ kind: 'delete' })}
                  colors={colors} primary disabled={saving} />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Reflection</Text>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.date, { color: colors.text }]}>
        {dateLabel}
      </Text>
      <View style={[styles.actions, styles.dateActions]}>
        <ReflectionAction label="Previous day" colors={colors} disabled={busy || !date} onPress={() => moveDay(-1)} />
        <ReflectionAction label="Next day" colors={colors} disabled={busy || !date || dateKey >= todayKey} onPress={() => moveDay(1)} />
        {dateKey !== todayKey && <ReflectionAction label="Today" colors={colors} disabled={busy} onPress={() => selectDate(todayKey)} />}
      </View>
      <Text accessibilityRole="header" style={[styles.section, { color: colors.text }]}>Mood</Text>
      {day === 'loading' ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Loading mood…</Text>
      ) : day === 'error' ? (
        <View style={styles.status}>
          <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not load this day’s mood.</Text>
          <ReflectionAction label="Retry loading mood" colors={colors} onPress={retryRead} />
        </View>
      ) : (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="Mood" style={[styles.moods, { borderColor: colors.border }]}>
            {moods.map((option) => {
              const checked = option === entry?.mood;
              return (
                <Pressable key={option} accessibilityRole="radio" accessibilityLabel={moodLabels[option]}
                  accessibilityState={{ checked, disabled: busy || moodChangePending }} disabled={busy || moodChangePending}
                  onPress={() => void save({ kind: 'mood', mood: option })}
                  style={({ pressed }) => [styles.mood, {
                    borderColor: colors.border, backgroundColor: pressed || checked ? colors.currentDay : colors.background,
                  }]}>
                  <Text style={[styles.moodLabel, { color: colors.text, fontWeight: checked ? '700' : '500' }]}>{moodLabels[option]}</Text>
                  {checked && <Text accessible={false} aria-hidden style={{ color: colors.text }}>✓</Text>}
                </Pressable>
              );
            })}
          </View>
          {saving && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Saving mood…</Text>}
          {operation === 'reload' && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Reloading mood…</Text>}
          {moodChangePending && (
            <View style={styles.status}>
              <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not confirm your mood was saved.</Text>
              <View style={styles.actions}>
                <ReflectionAction label="Retry saving mood" colors={colors} disabled={busy} onPress={() => void save(failed)} />
                <ReflectionAction label="Reload mood" colors={colors} disabled={busy} onPress={() => void reloadMood()} />
              </View>
            </View>
          )}
          {entry && (
            <View style={styles.reflection}>
              <Text accessibilityRole="header" style={[styles.section, { color: colors.text }]}>Daily reflection</Text>
              {entry.text !== null && <Text style={[styles.body, { color: colors.text }]}>{entry.text}</Text>}
              <View style={styles.actions}>
                <ReflectionAction label={entry.text === null ? 'Add reflection' : 'Edit reflection'} colors={colors}
                  disabled={busy || moodChangePending} onPress={() => { setDraft(entry.text ?? ''); setPanel('edit'); }} />
                <ReflectionAction label="Delete entry" colors={colors} disabled={busy || moodChangePending}
                  onPress={() => setPanel('delete')} />
              </View>
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: layout.pageInset, paddingTop: 16, paddingBottom: 24 },
  title: { ...typography.title, marginBottom: 20 },
  date: { fontSize: 17, fontWeight: '600', marginBottom: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  dateActions: { marginBottom: 24 },
  action: {
    ...controls.target, alignSelf: 'flex-start',
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8,
  },
  actionLabel: { fontSize: 15, fontWeight: '600' },
  section: { fontSize: 20, fontWeight: '700', marginBottom: 8 },
  moods: { borderTopWidth: StyleSheet.hairlineWidth, marginBottom: 8 },
  mood: {
    minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4, paddingVertical: 8,
  },
  moodLabel: { fontSize: 16, flexShrink: 1 },
  status: { gap: 8 },
  reflection: { gap: 8, marginTop: 16 },
  body: { fontSize: 16, lineHeight: 23 },
  editor: { gap: 12 },
  input: { minHeight: 110, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 12, fontSize: 16, textAlignVertical: 'top' },
});
