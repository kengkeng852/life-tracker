import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { localDateKey } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localMoney } from '../../storage/local-money';
import { palettes } from '../../theme/palette';
import { useStorageRevision, useSyncEdit } from '../backup/restore-context';
import { moneyPeriod, periodOptions, summarizeMoney, type MonthlyBudget, type Period } from './money-period';
import { SlipImport } from './slip-import';
import { formatBaht, moneyCategoryLimit, moneyNameLimit, parseBaht, validateTransaction, type Transaction, type TransactionKind } from './transaction';

type Draft = { amount: string; category: string; dateKey: string; kind: TransactionKind; original?: Transaction; name?: string };
type LimitDraft = { month: string; amount: string; hasLimit: boolean };
type Colors = typeof palettes.ink | typeof palettes.graphite;

const transactionTypes = { expense: 'Expense', income: 'Income' } as const;

export function MoneyScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const today = localDateKey(useToday());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const date = selectedDate ?? today;
  const [period, setPeriod] = useState<Period>('Week');
  const { start, end, earlier, later } = moneyPeriod(date, period);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [limitDraft, setLimitDraft] = useState<LimitDraft | null>(null);
  const [budgetResult, setBudgetResult] = useState<{ key: string; budget: MonthlyBudget | null }>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [entries, setEntries] = useState<Transaction[]>([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retryingCreate, setRetryingCreate] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const revision = useStorageRevision('money');
  useSyncEdit('money', draft !== null || limitDraft !== null || saving || importing);
  const key = `${start}/${end}/${refresh}/${revision}`;
  const month = date.slice(0, 7);
  const budgetKey = `${month}/${refresh}/${revision}`;
  const pendingCreate = useRef<Transaction | null>(null);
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

  useFocusEffect(useCallback(() => {
    let current = true;
    localMoney.readMonthlyBudget(month).then((budget) => {
      if (current) setBudgetResult({ key: budgetKey, budget });
    }).catch(() => {
      if (current) setBudgetResult({ key: budgetKey, budget: null });
    });
    return () => { current = false; };
  }, [month, budgetKey]));

  function movePeriod(nextDate: string | null) {
    if (nextDate === null) return;
    const next = moneyPeriod(nextDate, period);
    setSelectedDate(today >= next.start && today <= next.end ? null : nextDate);
  }

  function openTransaction(kind: TransactionKind) {
    setError('');
    setDraft({ kind, amount: '', category: '', dateKey: date });
  }

  function editTransaction(entry: Transaction) {
    setError('');
    setDraft({ original: entry, kind: entry.kind, dateKey: entry.dateKey, category: entry.category, name: entry.name, amount: (entry.satang / 100).toFixed(2) });
  }

  function closeEditor() {
    pendingCreate.current = null;
    setRetryingCreate(false);
    setError('');
    setConfirmDelete(false);
    setDraft(null);
  }

  function cancelEditor() {
    if (inFlight.current) return;
    if (pendingCreate.current) setRefresh((value) => value + 1);
    closeEditor();
  }

  async function saveTransaction(current: Draft) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const payload = pendingCreate.current ?? validateTransaction({
        id: current.original?.id ?? '', kind: current.kind, category: current.category,
        dateKey: current.dateKey.trim(), satang: parseBaht(current.amount),
        ...(current.name === undefined ? {} : { name: current.name }),
      });
      if (current.original) {
        await localMoney.update(payload);
      } else {
        // A failed acknowledgement can follow a committed insert. Retry the same entry and ID.
        pendingCreate.current ??= { ...payload, id: await localMoney.newId() };
        await localMoney.add(pendingCreate.current);
      }
      closeEditor();
      setSelectedCategory(null);
      setSelectedDate(payload.dateKey === today ? null : payload.dateKey);
      setRefresh((value) => value + 1);
    } catch (failure) {
      if (pendingCreate.current) {
        setRetryingCreate(true);
        setError(`Could not confirm this ${current.kind} was saved. Retry save or cancel to review your transactions.`);
      } else {
        setError(failure instanceof RangeError ? failure.message : `Could not save ${current.kind}. Try again.`);
      }
      if (current.original) setRefresh((value) => value + 1);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function deleteTransaction(original: Transaction) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      await localMoney.remove(original.id);
      closeEditor();
      setRefresh((value) => value + 1);
    } catch {
      setError(`Could not delete ${original.kind}. Try again.`);
      setRefresh((value) => value + 1);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function editMonthlyLimit(limit: number | null) {
    setError('');
    setLimitDraft({ month, amount: limit === null ? '' : (limit / 100).toFixed(2), hasLimit: limit !== null });
  }

  function cancelMonthlyLimit() {
    if (inFlight.current) return;
    if (error) setRefresh((value) => value + 1);
    setError('');
    setLimitDraft(null);
  }

  async function saveMonthlyLimit(current: LimitDraft, clear = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      await localMoney.setMonthlyLimit(current.month, clear ? null : parseBaht(current.amount));
      setLimitDraft(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message
        : `Could not confirm the monthly limit was ${clear ? 'cleared' : 'saved'}. Try again or cancel to review it.`);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const { income, spent, net, spendingByCategory } = summarizeMoney(entries);
  const periodLabel = start === end ? start : `${start} – ${end}`;
  const categoryEntries = entries.filter(({ kind, category }) => kind === 'expense' && category === selectedCategory);
  const closeCategory = () => setSelectedCategory(null);
  const currentBudget = budgetResult?.key === budgetKey ? budgetResult.budget : undefined;

  function closeImport(refreshMoney: boolean) {
    setImporting(false);
    if (refreshMoney) setRefresh((value) => value + 1);
  }

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.row}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Money</Text>
      {!draft && !limitDraft && <View style={styles.row}>
        <Pressable accessibilityRole="button" style={[styles.action, { backgroundColor: colors.text }]} onPress={() => openTransaction('expense')}>
          <Text style={{ color: colors.background }}>Add expense</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={[styles.action, { backgroundColor: colors.surface }]} onPress={() => openTransaction('income')}>
          <Text style={{ color: colors.text }}>Add income</Text>
        </Pressable>
      </View>}
    </View>
    {limitDraft ? <>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{`Monthly limit · ${limitDraft.month}`}</Text>
      {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
      <View style={styles.field}>
        <Text style={{ color: colors.text }}>Monthly limit (THB)</Text>
        <TextInput accessibilityLabel="Monthly limit (THB)" value={limitDraft.amount} editable={!saving} keyboardType="decimal-pad" maxLength={16}
          onChangeText={(amount) => { if (!inFlight.current) setLimitDraft({ ...limitDraft, amount }); }}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      </View>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" disabled={saving} style={styles.action} onPress={cancelMonthlyLimit}>
          <Text style={{ color: colors.text }}>Cancel</Text>
        </Pressable>
        {limitDraft.hasLimit && <Pressable accessibilityRole="button" disabled={saving} style={styles.action}
          onPress={() => void saveMonthlyLimit(limitDraft, true)}>
          <Text style={{ color: colors.text }}>Clear monthly limit</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" disabled={saving} style={[styles.action, { backgroundColor: colors.text }]}
          onPress={() => void saveMonthlyLimit(limitDraft)}>
          <Text style={{ color: colors.background }}>Save monthly limit</Text>
        </Pressable>
      </View>
    </> : confirmDelete && draft?.original ? <>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{`Delete this ${draft.kind}?`}</Text>
      <Text style={{ color: colors.text }}>{`${draft.original.name ?? draft.original.category} · ${draft.original.dateKey} · ${formatBaht(draft.original.satang)}`}</Text>
      {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
      <View style={styles.row}>
        <Pressable accessibilityRole="button" disabled={saving} style={styles.action} onPress={() => { setConfirmDelete(false); setError(''); }}>
          <Text style={{ color: colors.text }}>Cancel deletion</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={saving} style={[styles.action, { backgroundColor: colors.text }]}
          onPress={() => { if (draft.original) void deleteTransaction(draft.original); }}>
          <Text style={{ color: colors.background }}>Confirm delete</Text>
        </Pressable>
      </View>
    </> : draft ? <>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{`${draft.original ? 'Edit' : 'New'} ${draft.kind}`}</Text>
      {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
      {([
        { field: 'name', label: 'Expense name', keyboardType: 'default', length: moneyNameLimit },
        { field: 'amount', label: 'Amount (THB)', keyboardType: 'decimal-pad', length: 16 },
        { field: 'category', label: 'Category', keyboardType: 'default', length: moneyCategoryLimit },
        { field: 'dateKey', label: 'Date (YYYY-MM-DD)', keyboardType: 'default', length: 10 },
      ] as const).filter(({ field }) => field !== 'name' || draft.name !== undefined).map(({ field, label, keyboardType, length }) => <View key={field} style={styles.field}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={draft[field]} editable={!saving && !retryingCreate} keyboardType={keyboardType} maxLength={length}
          onChangeText={(value) => { if (!inFlight.current && !pendingCreate.current) setDraft({ ...draft, [field]: value }); }}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      </View>)}
      <View style={styles.row}>
        <Pressable accessibilityRole="button" disabled={saving} style={styles.action} onPress={cancelEditor}>
          <Text style={{ color: colors.text }}>Cancel</Text>
        </Pressable>
        {draft.original && <Pressable accessibilityRole="button" disabled={saving} style={styles.action}
          onPress={() => { setError(''); setConfirmDelete(true); }}>
          <Text style={{ color: colors.text }}>{`Delete ${draft.kind}`}</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" disabled={saving} style={[styles.action, { backgroundColor: colors.text }]} onPress={() => void saveTransaction(draft)}>
          <Text style={{ color: colors.background }}>{retryingCreate ? 'Retry save' : `Save ${draft.kind}`}</Text>
        </Pressable>
      </View>
    </> : <>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" style={[styles.action, { backgroundColor: colors.surface }]}
          onPress={() => { setImportNotice(''); setImporting(true); }}>
          <Text style={{ color: colors.text }}>Import slips</Text>
        </Pressable>
      </View>
      {importNotice !== '' && <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{importNotice}</Text>}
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
        <Text style={[styles.periodLabel, { color: colors.text }]}>{periodLabel}</Text>
        <Pressable accessibilityRole="button" style={styles.action} disabled={later === null} onPress={() => movePeriod(later)}>
          <Text style={{ color: later === null ? colors.muted : colors.text }}>Later</Text>
        </Pressable>
      </View>
      {loadedKey !== key ? <Text style={{ color: colors.muted }}>Loading transactions…</Text>
        : loadError ? <Pressable accessibilityRole="button" style={styles.action} onPress={() => setRefresh((value) => value + 1)}>
          <Text style={{ color: colors.text }}>Retry loading transactions</Text>
        </Pressable> : <>
          <View style={[styles.summary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text accessibilityLabel={`Net for this period, income minus expenses, ${formatBaht(net)}`}
              style={[styles.heading, { color: colors.text }]}>Net {formatBaht(net)}</Text>
            <View style={styles.row}>
              <Text style={{ color: colors.text }}>Income {formatBaht(income)}</Text>
              <Text style={{ color: colors.text }}>Spent {formatBaht(spent)}</Text>
            </View>
            <BudgetMeter month={month} budget={currentBudget} colors={colors} onEdit={editMonthlyLimit}
              onRetry={() => setRefresh((value) => value + 1)} />
          </View>
          <View accessibilityLabel="Spending by category">
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Spending by category</Text>
            {spendingByCategory.length === 0 ? <Text style={{ color: colors.muted }}>No spending yet</Text>
              : spendingByCategory.map(([category, satang]) => <Pressable key={category} accessibilityRole="button"
                accessibilityLabel={`${category}, ${formatBaht(satang)}`} accessibilityHint="Shows expenses in this period"
                onPress={() => setSelectedCategory(category)} style={[styles.entry, styles.category, { borderColor: colors.border }]}>
                <View style={styles.row}>
                  <Text style={[styles.entryLabel, { color: colors.text }]}>{category}</Text>
                  <Text style={[styles.heading, { color: colors.text }]}>{formatBaht(satang)}</Text>
                </View>
                <View accessible={false} style={[styles.bar, { backgroundColor: colors.currentDay }]}>
                  <View style={[styles.bar, { backgroundColor: colors.text, width: `${satang / spent * 100}%` }]} />
                </View>
              </Pressable>)}
          </View>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Transactions</Text>
          {entries.length === 0 ? <Text style={{ color: colors.muted }}>No transactions this period.</Text>
            : <TransactionList entries={entries} colors={colors} showDate={period !== 'Day'} onEdit={editTransaction} />}
        </>}
    </>}
    {selectedCategory !== null && !draft && <Modal presentationStyle="pageSheet" onRequestClose={closeCategory}>
      <ScrollView accessibilityLabel={`${selectedCategory} transactions`} style={{ backgroundColor: colors.background }} contentContainerStyle={styles.screen}>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.title, styles.entryLabel, { color: colors.text }]}>{selectedCategory}</Text>
          <Pressable accessibilityRole="button" style={styles.action} onPress={closeCategory}>
            <Text style={{ color: colors.text }}>Back to Money</Text>
          </Pressable>
        </View>
        <Text style={{ color: colors.muted }}>{periodLabel}</Text>
        {loadedKey !== key ? <Text style={{ color: colors.muted }}>Loading transactions…</Text>
          : loadError ? <Pressable accessibilityRole="button" style={styles.action} onPress={() => setRefresh((value) => value + 1)}>
            <Text style={{ color: colors.text }}>Retry loading transactions</Text>
          </Pressable> : categoryEntries.length === 0 ? <Text style={{ color: colors.muted }}>No expenses in this category for this period.</Text>
            : <TransactionList entries={categoryEntries} colors={colors} showDate onEdit={editTransaction} />}
      </ScrollView>
    </Modal>}
    {importing && <SlipImport initialDate={date} colors={colors} onClose={closeImport} onSave={(expenseDate, message) => {
      setImportNotice(message);
      setSelectedDate(expenseDate === today ? null : expenseDate);
      closeImport(true);
    }} />}
  </ScrollView>;
}

function BudgetMeter({ month, budget, colors, onEdit, onRetry }: {
  month: string; budget: MonthlyBudget | null | undefined; colors: Colors;
  onEdit: (limit: number | null) => void; onRetry: () => void;
}) {
  const limit = budget?.limit ?? null;
  const spent = budget?.spent ?? 0;
  const balance = (limit ?? 0) - spent;
  return <View style={[styles.budget, { borderColor: colors.border }]}>
    <View style={styles.row}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{`Monthly budget · ${month}`}</Text>
      {budget && <Pressable accessibilityRole="button" accessibilityLabel={limit === null ? 'Set monthly limit' : 'Edit monthly limit'}
        style={[styles.action, { backgroundColor: colors.currentDay }]} onPress={() => onEdit(limit)}>
        <Text style={{ color: colors.text }}>{limit === null ? 'Set limit' : 'Edit limit'}</Text>
      </Pressable>}
    </View>
    {budget === undefined ? <Text style={{ color: colors.muted }}>Loading monthly budget…</Text>
      : budget === null ? <Pressable accessibilityRole="button" style={styles.action} onPress={onRetry}>
        <Text style={{ color: colors.text }}>Retry loading monthly budget</Text>
      </Pressable> : limit === null ? <Text style={{ color: colors.muted }}>No monthly limit set</Text> : <>
        <Text style={{ color: colors.text }}>{`${formatBaht(spent)} of ${formatBaht(limit)} spent`}</Text>
        <View accessible={false} style={[styles.bar, { backgroundColor: colors.currentDay }]}>
          <View style={[styles.bar, { backgroundColor: colors.text, width: `${Math.min(spent / limit, 1) * 100}%` }]} />
        </View>
        <Text style={{ color: balance < 0 ? colors.text : colors.muted }}>
          {`${formatBaht(Math.abs(balance))} ${balance < 0 ? 'over limit' : 'remaining'}`}
        </Text>
      </>}
  </View>;
}

function TransactionList({ entries, colors, showDate, onEdit }: {
  entries: Transaction[]; colors: Colors; showDate: boolean; onEdit: (entry: Transaction) => void;
}) {
  return entries.map((entry) => <Pressable key={entry.id} accessibilityRole="button" onPress={() => onEdit(entry)}
    accessibilityLabel={`Edit ${entry.kind}, ${entry.name ? `${entry.name}, ` : ''}${entry.category}, ${formatBaht(entry.satang)}, ${entry.dateKey}`}
    style={[styles.row, styles.entry, { borderColor: colors.border }]}>
    <View style={styles.entryLabel}>
      <Text style={{ color: colors.text }}>{entry.name ?? entry.category}</Text>
      <Text style={{ color: colors.muted }}>
        {`${entry.name ? `${entry.category} · ` : ''}${showDate ? `${entry.dateKey} · ` : ''}${transactionTypes[entry.kind]}`}
      </Text>
    </View>
    <Text style={[styles.heading, { color: colors.text }]}>
      {entry.kind === 'income' ? `+${formatBaht(entry.satang)}` : formatBaht(-entry.satang)}
    </Text>
  </Pressable>);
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
  budget: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 4, paddingTop: 6, gap: 6 },
  field: { gap: 5 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  entry: { minHeight: 44, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  entryLabel: { flexShrink: 1, gap: 3 },
  category: { gap: 6 },
  bar: { borderRadius: 4, height: 5 },
});
