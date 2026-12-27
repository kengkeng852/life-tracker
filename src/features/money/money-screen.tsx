import { useFocusEffect } from 'expo-router';
import { useCallback, useContext, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { localDateKey } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localMoney } from '../../storage/local-money';
import { palettes } from '../../theme/palette';
import { RestoreContext } from '../backup/restore-context';
import { formatBaht, parseBaht, validateExpense, type Expense } from './transaction';

type Draft = { amount: string; category: string; dateKey: string };

export function MoneyScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const today = localDateKey(useToday());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [entries, setEntries] = useState<Expense[]>([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const { revision } = useContext(RestoreContext);
  const key = `${date}/${refresh}/${revision}`;
  const pending = useRef<{ key: string; id: string } | null>(null);
  const inFlight = useRef(false);

  useFocusEffect(useCallback(() => {
    let current = true;
    localMoney.list(date).then((rows) => {
      if (!current) return;
      setEntries(rows);
      setLoadError(false);
    }).catch(() => { if (current) setLoadError(true); }).finally(() => {
      if (current) setLoadedKey(key);
    });
    return () => { current = false; };
  }, [date, key]));

  function openExpense() {
    pending.current = null;
    setError('');
    setDraft({ amount: '', category: '', dateKey: date });
  }

  async function saveExpense(current: Draft) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const payload = validateExpense({ id: '', category: current.category, dateKey: current.dateKey.trim(), satang: parseBaht(current.amount) });
      const request = JSON.stringify(payload);
      if (pending.current?.key !== request) pending.current = { id: await localMoney.newId(), key: request };
      await localMoney.add({ ...payload, id: pending.current.id });
      pending.current = null;
      setSelectedDate(payload.dateKey === today ? null : payload.dateKey);
      setDraft(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message : 'Could not save expense. Try again.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.row}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Money</Text>
      {!draft && <Pressable accessibilityRole="button" style={[styles.action, { backgroundColor: colors.text }]} onPress={openExpense}>
        <Text style={{ color: colors.background }}>Add expense</Text>
      </Pressable>}
    </View>
    {draft ? <>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>New expense</Text>
      {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
      {([
        { field: 'amount', label: 'Amount (THB)', keyboardType: 'decimal-pad', length: 16 },
        { field: 'category', label: 'Category', keyboardType: 'default', length: 64 },
        { field: 'dateKey', label: 'Date (YYYY-MM-DD)', keyboardType: 'default', length: 10 },
      ] as const).map(({ field, label, keyboardType, length }) => <View key={field} style={styles.field}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={draft[field]} editable={!saving} keyboardType={keyboardType} maxLength={length}
          onChangeText={(value) => setDraft({ ...draft, [field]: value })}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      </View>)}
      <View style={styles.row}>
        <Pressable accessibilityRole="button" disabled={saving} style={styles.action} onPress={() => { setDraft(null); setError(''); }}>
          <Text style={{ color: colors.text }}>Cancel</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={saving} style={[styles.action, { backgroundColor: colors.text }]} onPress={() => void saveExpense(draft)}>
          <Text style={{ color: colors.background }}>Save expense</Text>
        </Pressable>
      </View>
    </> : <>
      <Text style={{ color: colors.muted }}>{date === today ? 'Today' : date}</Text>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Transactions</Text>
      {loadedKey !== key ? <Text style={{ color: colors.muted }}>Loading transactions…</Text>
        : loadError ? <Pressable accessibilityRole="button" style={styles.action} onPress={() => setRefresh((value) => value + 1)}>
          <Text style={{ color: colors.text }}>Retry loading transactions</Text>
        </Pressable> : entries.length === 0 ? <Text style={{ color: colors.muted }}>No transactions for this day.</Text>
          : entries.map((entry) => <View key={entry.id} style={[styles.row, styles.entry, { borderColor: colors.border }]}>
            <Text style={{ color: colors.text, flexShrink: 1 }}>{entry.category}</Text>
            <Text style={[styles.heading, { color: colors.text }]}>{formatBaht(entry.satang)}</Text>
          </View>)}
    </>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { padding: 20, paddingBottom: 32, gap: 14 },
  title: { fontSize: 34, fontWeight: '700' },
  heading: { fontSize: 17, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 22, paddingHorizontal: 14 },
  field: { gap: 5 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  entry: { minHeight: 44, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
});
