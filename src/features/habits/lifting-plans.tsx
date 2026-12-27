import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { localDateKey, parseLocalDate } from '../../dates/local-date';
import { localNutrition } from '../../storage/local-nutrition';
import type { LiftingPlan } from '../../storage/nutrition-storage';
import { palettes } from '../../theme/palette';
import type { liftingWeek } from './lifting';

type Session = ReturnType<typeof liftingWeek>['sessions'][number];

export function LiftingPlans({ sessions, renderCompletion, colors }: {
  sessions: Session[];
  renderCompletion: (day: Session) => ReactNode;
  colors: typeof palettes.ink;
}) {
  const [plans, setPlans] = useState<LiftingPlan[]>([]);
  const [loadedWeek, setLoadedWeek] = useState('');
  const [revision, setRevision] = useState(0);
  const [move, setMove] = useState<LiftingPlan | null>(null);
  const [destination, setDestination] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef<{ dateKey: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const firstDay = sessions[0].key;
  const lastDay = sessions[sessions.length - 1].key;
  const today = localDateKey(new Date());
  const currentWeek = `${firstDay}/${revision}`;

  useFocusEffect(useCallback(() => {
    let current = true;
    localNutrition.listPlans(firstDay, lastDay).then((value) => {
      if (!current) return;
      setPlans(value);
      setLoadedWeek(currentWeek);
    }).catch(() => { if (current) setError('Could not load lifting plans.'); });
    return () => { current = false; };
  }, [firstDay, lastDay, currentWeek]));

  async function write(operation: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      await operation();
      pending.current = null;
      setMove(null);
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message : 'Could not save lifting plan. Try again.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function save(dateKey: string, id?: string) {
    return write(async () => {
      if (!parseLocalDate(dateKey) || dateKey < localDateKey(new Date())) throw new RangeError('Enter today or a future date in YYYY-MM-DD format.');
      if (sessions.some((day) => day.key === dateKey && day.status === 'Completed')) throw new RangeError('Lifting is already completed for that date.');
      if (id) return localNutrition.savePlan(id, dateKey);
      if (pending.current?.dateKey !== dateKey) pending.current = { dateKey, id: await localNutrition.newId() };
      await localNutrition.savePlan(pending.current.id, dateKey);
    });
  }

  return <>
    {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
    {sessions.map((day) => {
      const plan = loadedWeek === currentWeek ? plans.find((item) => item.dateKey === day.key) : undefined;
      const planned = plan && day.status !== 'Completed';
      const label = day.date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
      return <View key={day.key} style={[styles.row, { borderColor: colors.border }]}>
        <View>
          <Text style={{ color: colors.text }}>{label}</Text>
          <Text style={{ color: colors.muted }}>{planned ? 'Planned' : day.status}</Text>
        </View>
        {!day.future && renderCompletion(day)}
        {loadedWeek === currentWeek && day.key >= today && day.status !== 'Completed' && (plan ? <>
          <Pressable accessibilityRole="button" accessibilityLabel={`Move lifting, ${day.key}`} disabled={saving || move !== null}
            onPress={() => { setDestination(day.key); setMove(plan); setError(''); }} style={styles.action}>
            <Text style={{ color: colors.text }}>Move</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Unplan lifting, ${day.key}`} disabled={saving || move !== null}
            onPress={() => { void write(() => localNutrition.removePlan(plan.id)); }} style={styles.action}>
            <Text style={{ color: colors.text }}>Unplan</Text>
          </Pressable>
        </> : <Pressable accessibilityRole="button" accessibilityLabel={`Plan lifting, ${day.key}`} disabled={saving || move !== null}
          onPress={() => { void save(day.key); }} style={styles.action}>
          <Text style={{ color: colors.text }}>Plan</Text>
        </Pressable>)}
      </View>;
    })}
    {move && <View style={styles.form}>
      <Text accessibilityRole="header" style={{ color: colors.text }}>Move lifting plan</Text>
      <Text style={{ color: colors.text }}>New date (YYYY-MM-DD)</Text>
      <TextInput accessibilityLabel="New lifting date" value={destination} onChangeText={setDestination} maxLength={10} editable={!saving}
        style={[styles.input, { borderColor: colors.border, color: colors.text }]} />
      <Pressable accessibilityRole="button" disabled={saving} onPress={() => { void save(destination.trim(), move.id); }} style={styles.action}>
        <Text style={{ color: colors.text }}>Save move</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={saving} onPress={() => { setMove(null); setError(''); }} style={styles.action}>
        <Text style={{ color: colors.text }}>Cancel move</Text>
      </Pressable>
    </View>}
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  form: { gap: 4 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
});
