import { useFocusEffect } from 'expo-router';
import { useCallback, useContext, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { localDateKey } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localMoney } from '../../storage/local-money';
import { palettes } from '../../theme/palette';
import { RestoreContext } from '../backup/restore-context';
import { moneyPeriod, periodOptions, summarizeMoney, type Period } from './money-period';
import { formatBaht, parseBaht, validateTransaction, type Transaction, type TransactionKind } from './transaction';

type Draft = { amount: string; category: string; dateKey: string; kind: TransactionKind };

const transactionTypes = { expense: 'Expense', income: 'Income' } as const;

export function MoneyScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const today = localDateKey(useToday());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const [period, setPeriod] = useState<Period>('Week');
  const { start, end, earlier, later } = moneyPeriod(date, period);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [entries, setEntries] = useState<Transaction[]>([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const { revision } = useContext(RestoreContext);
  const key = `${start}/${end}/${refresh}/${revision}`;
  const pending = useRef<{ key: string; id: string } | null>(null);
  const inFlight = useRef(false);

  useFocusEffect(useCallback(() => {
    let current = true;
    localMoney.list(start, end).then((rows) => {
      if (!current) return;
      setEntries(rows);
      setLoadError(false);
    }).catch(() => { if (current) setLoadError(true); }).finally(() => {
      if (current) setLoadedKey(key);
    });
    return () => { current = false; };
  }, [start, end, key]));

  function movePeriod(nextDate: string | null) {
    if (nextDate === null) return;
    const next = moneyPeriod(nextDate, period);
    setSelectedDate(today >= next.start && today <= next.end ? null : nextDate);
  }

  function openTransaction(kind: TransactionKind) {
    pending.current = null;
    setError('');
    setDraft({ kind, amount: '', category: '', dateKey: date });
  }

  async function saveTransaction(current: Draft) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const payload = validateTransaction({ id: '', kind: current.kind, category: current.category, dateKey: current.dateKey.trim(), satang: parseBaht(current.amount) });
      const request = JSON.stringify(payload);
      if (pending.current?.key !== request) pending.current = { id: await localMoney.newId(), key: request };
      await localMoney.add({ ...payload, id: pending.current.id });
      pending.current = null;
      setSelectedDate(payload.dateKey === today ? null : payload.dateKey);
      setDraft(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message : `Could not save ${current.kind}. Try again.`);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const { income, spent, net, largest } = summarizeMoney(entries);

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.row}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Money</Text>
      {!draft && <View style={styles.row}>
        <Pressable accessibilityRole="button" style={[styles.action, { backgroundColor: colors.text }]} onPress={() => openTransaction('expense')}>
          <Text style={{ color: colors.background }}>Add expense</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={[styles.action, { backgroundColor: colors.surface }]} onPress={() => openTransaction('income')}>
          <Text style={{ color: colors.text }}>Add income</Text>
        </Pressable>
      </View>}
    </View>
    {draft ? <>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{`New ${draft.kind}`}</Text>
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
        <Pressable accessibilityRole="button" disabled={saving} style={[styles.action, { backgroundColor: colors.text }]} onPress={() => void saveTransaction(draft)}>
          <Text style={{ color: colors.background }}>{`Save ${draft.kind}`}</Text>
        </Pressable>
      </View>
    </> : <>
      <View style={styles.row}>
        {periodOptions.map((option) => <Pressable key={option} accessibilityRole="button"
          accessibilityState={{ selected: option === period }}
          style={[styles.action, styles.periodOption, { backgroundColor: option === period ? colors.currentDay : colors.surface }]}
          onPress={() => setPeriod(option)}>
          <Text style={{ color: colors.text }}>{option}</Text>
        </Pressable>)}
      </View>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" style={styles.action} disabled={earlier === null} onPress={() => movePeriod(earlier)}>
          <Text style={{ color: earlier === null ? colors.muted : colors.text }}>Earlier</Text>
        </Pressable>
        <Text style={[styles.periodLabel, { color: colors.text }]}>
          {start === end ? start : `${start} – ${end}`}
        </Text>
        <Pressable accessibilityRole="button" style={styles.action} disabled={later === null} onPress={() => movePeriod(later)}>
          <Text style={{ color: later === null ? colors.muted : colors.text }}>Later</Text>
        </Pressable>
      </View>
      {loadedKey !== key ? <Text style={{ color: colors.muted }}>Loading transactions…</Text>
        : loadError ? <Pressable accessibilityRole="button" style={styles.action} onPress={() => setRefresh((value) => value + 1)}>
          <Text style={{ color: colors.text }}>Retry loading transactions</Text>
        </Pressable> : <>
          <View style={[styles.summary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.heading, { color: colors.text }]}>Net {formatBaht(net)}</Text>
            <View style={styles.row}>
              <Text style={{ color: colors.text }}>Income {formatBaht(income)}</Text>
              <Text style={{ color: colors.text }}>Spent {formatBaht(spent)}</Text>
            </View>
            <Text style={{ color: colors.muted }}>
              {largest ? `Largest expense category · ${largest[0]} · ${formatBaht(largest[1])}` : 'No spending yet'}
            </Text>
          </View>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Transactions</Text>
          {entries.length === 0 ? <Text style={{ color: colors.muted }}>No transactions this period.</Text>
            : entries.map((entry) => <View key={entry.id} style={[styles.row, styles.entry, { borderColor: colors.border }]}>
              <View style={styles.entryLabel}>
                <Text style={{ color: colors.text }}>{entry.category}</Text>
                <Text style={{ color: colors.muted }}>
                  {period === 'Day' ? transactionTypes[entry.kind] : `${entry.dateKey} · ${transactionTypes[entry.kind]}`}
                </Text>
              </View>
              <Text style={[styles.heading, { color: colors.text }]}>
                {entry.kind === 'income' ? `+${formatBaht(entry.satang)}` : formatBaht(-entry.satang)}
              </Text>
            </View>)}
        </>}
    </>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { padding: 20, paddingBottom: 32, gap: 14 },
  title: { fontSize: 34, fontWeight: '700' },
  heading: { fontSize: 17, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 22, paddingHorizontal: 14 },
  periodOption: { flexGrow: 1 },
  periodLabel: { flexShrink: 1, textAlign: 'center' },
  summary: { borderWidth: 1, borderRadius: 8, padding: 14, gap: 6 },
  field: { gap: 5 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  entry: { minHeight: 44, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  entryLabel: { flexShrink: 1, gap: 3 },
});
