import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { localDateKey, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localReflection } from '../../storage/local-reflection';
import { palettes } from '../../theme/palette';
import { moodLabels, moods, type Mood } from './mood';

const dateFormat: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };

function ReflectionAction({ label, onPress, colors, disabled = false }: {
  label: string;
  onPress: () => void;
  colors: typeof palettes.ink;
  disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.action, { borderColor: colors.border, backgroundColor: pressed ? colors.currentDay : colors.surface }]}>
      <Text style={[styles.actionLabel, { color: disabled ? colors.muted : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export function ReflectionScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const today = useToday();
  const todayKey = localDateKey(today);
  const [date, setDate] = useState(today);
  const dateKey = localDateKey(date);
  const [mood, setMood] = useState<Mood | null | 'loading' | 'error'>('loading');
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [retryMood, setRetryMood] = useState<Mood | null>(null);
  const writing = useRef(false);

  useEffect(() => {
    let current = true;
    function update(value: typeof mood) {
      if (current) setMood(value);
    }
    void localReflection.readMood(dateKey).then(update, () => update('error'));
    return () => { current = false; };
  }, [dateKey, revision]);

  function selectDate(next: Date) {
    if (writing.current || localDateKey(next) === dateKey) return;
    setMood('loading');
    setRetryMood(null);
    setDate(next);
  }

  function retryRead() {
    setMood('loading');
    setRevision((value) => value + 1);
  }

  async function saveMood(next: Mood) {
    if (writing.current || (next === mood && !retryMood)) return;
    writing.current = true;
    setSaving(true);
    setRetryMood(null);
    try {
      await localReflection.saveMood(dateKey, next);
      setMood(next);
    } catch {
      setRetryMood(next);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Reflection</Text>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.date, { color: colors.text }]}>
        {date.toLocaleDateString(undefined, dateFormat)}
      </Text>
      <View style={styles.dateActions}>
        <ReflectionAction label="Previous day" colors={colors} disabled={saving} onPress={() => selectDate(shiftLocalDay(date, -1))} />
        <ReflectionAction label="Next day" colors={colors} disabled={saving || dateKey >= todayKey}
          onPress={() => selectDate(shiftLocalDay(date, 1))} />
        {dateKey !== todayKey && <ReflectionAction label="Today" colors={colors} disabled={saving} onPress={() => selectDate(today)} />}
      </View>
      <Text accessibilityRole="header" style={[styles.section, { color: colors.text }]}>Mood</Text>
      {mood === 'loading' ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Loading mood…</Text>
      ) : mood === 'error' ? (
        <View style={styles.status}>
          <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not load this day’s mood.</Text>
          <ReflectionAction label="Retry loading mood" colors={colors} onPress={retryRead} />
        </View>
      ) : (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="Mood" style={[styles.moods, { borderColor: colors.border }]}>
            {moods.map((option) => {
              const checked = option === mood;
              return (
                <Pressable key={option} accessibilityRole="radio" accessibilityLabel={moodLabels[option]}
                  accessibilityState={{ checked, disabled: saving }} disabled={saving} onPress={() => void saveMood(option)}
                  style={({ pressed }) => [styles.mood, {
                    borderColor: colors.border, backgroundColor: pressed || checked ? colors.currentDay : colors.surface,
                  }]}>
                  <Text style={[styles.moodLabel, { color: colors.text, fontWeight: checked ? '700' : '500' }]}>{moodLabels[option]}</Text>
                  {checked && <Text accessible={false} aria-hidden style={{ color: colors.text }}>✓</Text>}
                </Pressable>
              );
            })}
          </View>
          {saving && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Saving mood…</Text>}
          {retryMood && (
            <View style={styles.status}>
              <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not confirm your mood was saved.</Text>
              <ReflectionAction label="Retry saving mood" colors={colors} onPress={() => void saveMood(retryMood)} />
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24 },
  title: { fontSize: 30, fontWeight: '700', marginBottom: 20 },
  date: { fontSize: 17, fontWeight: '600', marginBottom: 8 },
  dateActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 24 },
  action: {
    minHeight: 44, minWidth: 44, alignSelf: 'flex-start', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8,
  },
  actionLabel: { fontSize: 15, fontWeight: '600' },
  section: { fontSize: 20, fontWeight: '700', marginBottom: 8 },
  moods: { borderTopWidth: StyleSheet.hairlineWidth, marginBottom: 8 },
  mood: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 8,
  },
  moodLabel: { fontSize: 16, flexShrink: 1 },
  status: { gap: 8 },
});
