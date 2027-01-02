import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { BackHandler, PanResponder, Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { typography } from '../../theme/foundations';
import { DayPickerField } from '../../dates/day-picker';
import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localMoney } from '../../storage/local-money';
import { palettes } from '../../theme/palette';
import { useStorageRevision, useSyncEdit } from '../backup/restore-context';
import { CategoryRing, categoryColor, MonthBars, monthWindow, OverviewButton } from './money-charts';
import { moneyPeriod, summarizeMoney, type MonthlyBudget } from './money-period';
import { MoneyButton, MoneyField, MoneyHeading, MoneyNotice, MoneyPage, MoneyRow, MoneyTitle, moneyDateLabel, moneyPeriodLabel, moneyStyles, type MoneyColors } from './money-ui';
import { SlipImport, type ImportReceipt } from './slip-import';
import { formatBaht, moneyCategoryLimit, moneyNameLimit, parseBaht, validateTransaction, type Transaction, type TransactionKind } from './transaction';

type Draft = { amount: string; category: string; dateKey: string; kind: TransactionKind; original?: Transaction; name: string };
type LimitDraft = { month: string; amount: string; hasLimit: boolean };
type Correction = { before: Transaction; after: Transaction };
type Receipt = { correction: Correction; revision: string };

const transactionTypes = { expense: 'Expense', income: 'Income' } as const;
const transactionKinds = Object.keys(transactionTypes) as TransactionKind[];

function MoneySelector<T extends string>({ colors, options, value, label, disabled, onSelect }: {
  colors: MoneyColors; options: readonly T[]; value: T; label: (option: T) => string;
  disabled?: boolean; onSelect: (option: T) => void;
}) {
  return <View style={[styles.selector, { backgroundColor: colors.currentDay }]}>
    {options.map(option => <View key={option} style={styles.option}>
      <MoneyButton colors={colors} label={label(option)} selected={option === value} primary={option === value}
        disabled={disabled} onPress={() => onSelect(option)}>
        {label(option)}
      </MoneyButton>
    </View>)}
  </View>;
}
const shortDate = { day: 'numeric', month: 'short' } as const;

function signedBaht(satang: number) {
  return `${satang > 0 ? '+' : ''}${formatBaht(satang, true)}`;
}

function signedMoneyColor(colors: MoneyColors, satang: number) {
  if (satang === 0) return colors.text;
  if (colors === palettes.graphite) return satang > 0 ? '#9cdbb5' : '#ffaba4';
  return satang > 0 ? '#246345' : '#a33e38';
}

export function MoneyScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const { fontScale, width } = useWindowDimensions();
  const compactReport = fontScale > 1.3 || (width > 0 && width < 348);
  const today = localDateKey(useToday());
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [pickerYear, setPickerYear] = useState<number | null>(null);
  const [batch, setBatch] = useState<{ start: string; end: string } | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [transactionsOpen, setTransactionsOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [limitDraft, setLimitDraft] = useState<LimitDraft | null>(null);
  const [budgetResult, setBudgetResult] = useState<{ key: string; budget: MonthlyBudget | null }>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rows, setRows] = useState<Transaction[]>([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importReceipt, setImportReceipt] = useState<ImportReceipt | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [daily, setDaily] = useState<{ receipt: Receipt; totals: ReturnType<typeof summarizeMoney> | null }>();
  const [undoUnavailable, setUndoUnavailable] = useState(false);
  const [undoRetry, setUndoRetry] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const date = report ?? selectedDate ?? today;
  const period = 'Month';
  const range = moneyPeriod(date, period);
  const { earlier, later } = range;
  const { start, end } = transactionsOpen && batch ? batch : range;
  const months = monthWindow(range.start);
  const queryStart = report || transactionsOpen ? start : months[0];
  const entries = rows.filter(row => row.dateKey >= start && row.dateKey <= end);
  const showingReport = Boolean(report);
  const revision = useStorageRevision('money');
  useSyncEdit('money', draft !== null || limitDraft !== null || saving || importing);
  const key = `${queryStart}/${start}/${end}/${refresh}/${revision}`;
  const month = date.slice(0, 7);
  const budgetKey = `${month}/${refresh}/${revision}`;
  const pendingCreate = useRef<Transaction | null>(null);
  const pendingCorrection = useRef<Correction | null>(null);
  const inFlight = useRef(false);

  useFocusEffect(useCallback(() => {
    let current = true;
    localMoney.list(queryStart, end).then((rows) => {
      if (!current) return;
      setRows(rows);
      setLoadError(false);
    }).catch(() => { if (current) setLoadError(true); }).finally(() => {
      if (current) setLoadedKey(key);
    });
    return () => { current = false; };
  }, [queryStart, end, key]));

  useFocusEffect(useCallback(() => {
    if (!showingReport) return;
    let current = true;
    localMoney.readMonthlyBudget(month).then((budget) => {
      if (current) setBudgetResult({ key: budgetKey, budget });
    }).catch(() => {
      if (current) setBudgetResult({ key: budgetKey, budget: null });
    });
    return () => { current = false; };
  }, [month, budgetKey, showingReport]));

  useFocusEffect(useCallback(() => {
    if (!receipt || receipt.revision !== revision) return;
    let current = true;
    localMoney.list(receipt.correction.after.dateKey).then((rows) => {
      if (current) setDaily({ receipt, totals: summarizeMoney(rows) });
    }).catch(() => { if (current) setDaily({ receipt, totals: null }); });
    return () => { current = false; };
  }, [receipt, revision]));

  const reload = () => setRefresh((value) => value + 1);

  function selectDate(nextDate: string) {
    if (report) {
      setReport(nextDate);
      return;
    }
    setSelectedDate(nextDate === today ? null : nextDate);
  }

  function movePeriod(nextDate: string | null) {
    if (nextDate === null) return;
    const next = moneyPeriod(nextDate, period);
    selectDate(today >= next.start && today <= next.end ? today : nextDate);
  }

  function openMonthPicker() {
    setPickerYear(Number(date.slice(0, 4)));
  }

  function closeMonthPicker() {
    setPickerYear(null);
  }

  function chooseMonth(nextDate: string) {
    movePeriod(nextDate);
    closeMonthPicker();
  }

  function openTransaction(category = '') {
    setError('');
    setDraft({ kind: 'expense', amount: '', category, dateKey: date, name: '' });
  }

  function editTransaction(entry: Transaction) {
    setError('');
    setDraft({ original: entry, kind: entry.kind, dateKey: entry.dateKey, category: entry.category, name: entry.name ?? '', amount: (entry.satang / 100).toFixed(2) });
  }

  const closeEditor = useCallback(() => {
    pendingCreate.current = null;
    pendingCorrection.current = null;
    setRetrying(false);
    setError('');
    setConfirmDelete(false);
    setDraft(null);
  }, []);

  const cancelEditor = useCallback(() => {
    if (inFlight.current) return;
    if (pendingCreate.current || pendingCorrection.current) setRefresh((value) => value + 1);
    closeEditor();
  }, [closeEditor]);

  const closeReceipt = useCallback(() => {
    if (inFlight.current) return;
    setError('');
    setReceipt(null);
    if (undoRetry) setRefresh((value) => value + 1);
    setUndoRetry(false);
  }, [undoRetry]);

  function refreshAfterWrite(dateKey: string, category?: string) {
    if (selectedCategory !== null && selectedCategory !== category) setSelectedCategory(null);
    selectDate(dateKey);
    reload();
  }

  async function saveTransaction(current: Draft) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const payload = pendingCreate.current ?? pendingCorrection.current?.after ?? validateTransaction({
        id: current.original?.id ?? '', kind: current.kind, category: current.category,
        dateKey: current.dateKey.trim(), satang: parseBaht(current.amount),
        ...(current.kind === 'expense' && (current.original?.name !== undefined || current.name.trim()) ? { name: current.name } : {}),
      });
      if (current.original) {
        const retry = pendingCorrection.current !== null;
        const correction = pendingCorrection.current ?? { before: current.original, after: payload };
        pendingCorrection.current = correction;
        if (!await localMoney.correct(correction.before, correction.after, retry)) {
          pendingCorrection.current = null;
          setRetrying(false);
          setError('This transaction changed. Cancel and reopen it to make a new correction.');
          reload();
          return;
        }
        setUndoRetry(false);
        setUndoUnavailable(false);
        setReceipt({ correction, revision });
      } else {
        // A failed acknowledgement can follow a committed insert. Retry the same entry and ID.
        pendingCreate.current ??= { ...payload, id: await localMoney.newId() };
        await localMoney.add(pendingCreate.current);
      }
      closeEditor();
      refreshAfterWrite(payload.dateKey, payload.category);
    } catch (failure) {
      if (pendingCreate.current || pendingCorrection.current) {
        setRetrying(true);
        setError(`Could not confirm this ${current.kind} was saved. Retry save or cancel to review your transactions.`);
      } else {
        setError(failure instanceof RangeError ? failure.message : `Could not save ${current.kind}. Try again.`);
      }
      if (current.original) reload();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function undoCorrection(current: Receipt) {
    if (inFlight.current || current.revision !== revision || undoUnavailable) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const { before, after } = current.correction;
      if (!await localMoney.correct(after, before, undoRetry)) {
        setUndoUnavailable(true);
        setError('This transaction changed after the correction. It can no longer be undone here.');
        reload();
        return;
      }
      setReceipt(null);
      refreshAfterWrite(before.dateKey, before.category);
    } catch {
      setUndoRetry(true);
      setError('Could not confirm the undo. Retry undo or choose Done to review your transactions.');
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
      await localMoney.remove(original.id, original);
      closeEditor();
      reload();
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message : `Could not delete ${original.kind}. Try again.`);
      reload();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function editMonthlyLimit(limit: number | null) {
    setError('');
    setLimitDraft({ month, amount: limit === null ? '' : (limit / 100).toFixed(2), hasLimit: limit !== null });
  }

  const cancelMonthlyLimit = useCallback(() => {
    if (inFlight.current) return;
    if (error) setRefresh((value) => value + 1);
    setError('');
    setLimitDraft(null);
  }, [error]);

  async function saveMonthlyLimit(current: LimitDraft, clear = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      await localMoney.setMonthlyLimit(current.month, clear ? null : parseBaht(current.amount));
      setLimitDraft(null);
      reload();
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message
        : `Could not confirm the monthly limit was ${clear ? 'cleared' : 'saved'}. Try again or cancel to review it.`);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const cancelDeletion = useCallback(() => {
    if (inFlight.current) return;
    setError('');
    setConfirmDelete(false);
  }, []);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (importing) return false;
      if (confirmDelete) cancelDeletion();
      else if (draft) cancelEditor();
      else if (limitDraft) cancelMonthlyLimit();
      else if (receipt) closeReceipt();
      else if (importReceipt) setImportReceipt(null);
      else if (selectedCategory !== null) setSelectedCategory(null);
      else if (categoriesOpen) setCategoriesOpen(false);
      else if (transactionsOpen) setTransactionsOpen(false);
      else if (pickerYear !== null) setPickerYear(null);
      else if (report) setReport(null);
      else return false;
      return true;
    });
    return () => subscription.remove();
  }, [importing, confirmDelete, draft, limitDraft, receipt, importReceipt, selectedCategory, categoriesOpen, transactionsOpen,
    report, pickerYear, cancelDeletion, cancelEditor, cancelMonthlyLimit, closeReceipt]));

  const { income, spent, net, spendingByCategory } = summarizeMoney(entries);
  const periodLabel = moneyPeriodLabel(start, end, transactionsOpen && batch ? 'Week' : period);
  const categoryEntries = entries.filter(({ kind, category }) => kind === 'expense' && category === selectedCategory);
  const currentBudget = budgetResult?.key === budgetKey ? budgetResult.budget : undefined;
  const currentError = error && <MoneyNotice colors={colors} alert>{error}</MoneyNotice>;
  const isLoading = loadedKey !== key;
  const loadState = isLoading ? <MoneyNotice colors={colors}>Loading transactions…</MoneyNotice>
    : loadError ? <MoneyButton colors={colors} onPress={reload}>Retry loading transactions</MoneyButton> : null;
  const budget = <BudgetMeter month={month} budget={currentBudget} colors={colors} onEdit={editMonthlyLimit} onRetry={reload} />;

  function showTransactions(entries: readonly Transaction[] = []) {
    const dates = entries.map(entry => entry.dateKey).sort();
    setBatch(dates.length ? { start: dates[0], end: dates[dates.length - 1] } : null);
    setImportReceipt(null);
    setTransactionsOpen(true);
  }

  if (importing) return <SlipImport initialDate={date} colors={colors} categories={spendingByCategory.map(([category]) => category)}
    onClose={() => setImporting(false)} onManual={() => { setImporting(false); openTransaction(); }}
    onReviewTransactions={(entries) => { setImporting(false); showTransactions(entries); reload(); }} onSave={(saved) => {
      setImportReceipt(saved);
      selectDate(saved.dateKey);
      setImporting(false);
      reload();
    }} />;

  if (importReceipt) return <MoneyPage key="import-receipt" colors={colors} action={<MoneyButton colors={colors} primary onPress={() => showTransactions(importReceipt.entries)}>View transactions</MoneyButton>}>
    <MoneyTitle colors={colors} title={importReceipt.entries.length ? 'Expenses saved' : 'Import reviewed'} back={() => showTransactions(importReceipt.entries)}
      right={<MoneyButton colors={colors} onPress={() => setImportReceipt(null)}>Done</MoneyButton>} />
    <MoneyHeading colors={colors}>{importReceipt.heading}</MoneyHeading>
    {importReceipt.notice && <MoneyNotice colors={colors}>{importReceipt.notice}</MoneyNotice>}
    {importReceipt.entries.map((entry) => <MoneyRow key={entry.id} colors={colors} label={entry.name ?? entry.category} value={formatBaht(entry.satang, true)} />)}
    <MoneyRow colors={colors} label="Total" value={formatBaht(importReceipt.entries.reduce((sum, entry) => sum + entry.satang, 0), true)} />
  </MoneyPage>;

  if (receipt) {
    const { before, after } = receipt.correction;
    const totals = daily?.receipt === receipt ? daily.totals : undefined;
    const sectionChanged = receipt.revision !== revision;
    return <MoneyPage key="correction-receipt" colors={colors} action={<MoneyButton colors={colors} primary onPress={() => void undoCorrection(receipt)}
      disabled={saving || undoUnavailable || sectionChanged}>{undoRetry ? 'Retry undo' : 'Undo correction'}</MoneyButton>}>
      <MoneyTitle colors={colors} title="Correction saved" back={closeReceipt}
        right={<MoneyButton colors={colors} disabled={saving} onPress={closeReceipt}>Done</MoneyButton>} />
      <MoneyHeading colors={colors}>{`${after.name ?? after.category} ${formatBaht(after.satang, true)}`}</MoneyHeading>
      {currentError}
      {sectionChanged && <MoneyNotice colors={colors}>Money changed since this correction. Review your transactions for current totals.</MoneyNotice>}
      <MoneyRow colors={colors} label="Previous amount" value={formatBaht(before.satang, true)} />
      {!sectionChanged && (totals ? <>
        {after.kind === 'expense' && <MoneyRow colors={colors} label={`New ${after.category.toLocaleLowerCase()} total`}
          value={formatBaht(totals.spendingByCategory.find(([category]) => category === after.category)?.[1] ?? 0, true)} />}
        <MoneyRow colors={colors} label="Daily spending" value={formatBaht(totals.spent, true)} />
        <MoneyRow colors={colors} label="Daily net" value={formatBaht(totals.net, true)} />
      </> : <MoneyNotice colors={colors}>{totals === null ? 'Daily totals are unavailable.' : 'Loading daily totals…'}</MoneyNotice>)}
    </MoneyPage>;
  }

  if (confirmDelete && draft?.original) {
    const original = draft.original;
    return <MoneyPage key="remove-confirmation" colors={colors} action={<MoneyButton colors={colors} primary disabled={saving}
      onPress={() => void deleteTransaction(original)}>{`Remove ${original.kind}`}</MoneyButton>}>
      <MoneyTitle colors={colors} title={`Remove ${original.kind}?`} back={cancelDeletion}
        right={<MoneyButton colors={colors} disabled={saving} onPress={cancelDeletion}>Cancel</MoneyButton>} />
      <MoneyRow colors={colors} label={original.name ?? original.category} value={formatBaht(original.satang, true)} />
      <MoneyNotice colors={colors}>{`This changes the totals for ${moneyDateLabel(original.dateKey, { day: 'numeric', month: 'long' })}.`}</MoneyNotice>
      {currentError}
    </MoneyPage>;
  }

  if (draft) {
    const editable = !saving && !retrying;
    const change = (field: 'amount' | 'category' | 'dateKey' | 'name', value: string) => {
      if (!inFlight.current && !pendingCreate.current && !pendingCorrection.current) setDraft((current) => current && { ...current, [field]: value });
    };
    function nameField() {
      return draft?.kind === 'expense' && <MoneyField colors={colors} label="Name" accessibilityLabel="Expense name" value={draft.name}
        onChangeText={(value) => change('name', value)} maxLength={moneyNameLimit} editable={editable} placeholder="Optional" />;
    }
    return <MoneyPage key="transaction-editor" colors={colors} action={<MoneyButton colors={colors} primary disabled={saving} onPress={() => void saveTransaction(draft)}>
      {retrying ? 'Retry save' : draft.original ? 'Save correction' : `Save ${draft.kind}`}
    </MoneyButton>}>
      <MoneyTitle colors={colors} title={draft.original ? `Edit ${draft.kind}` : 'New transaction'} back={cancelEditor}
        right={<MoneyButton colors={colors} disabled={saving} onPress={cancelEditor}>Cancel</MoneyButton>} />
      {currentError}
      {!draft.original && <MoneySelector colors={colors} options={transactionKinds} value={draft.kind}
        label={kind => transactionTypes[kind]} disabled={!editable} onSelect={kind => setDraft({ ...draft, kind })} />}
      {draft.original && nameField()}
      <MoneyField colors={colors} label="Amount" accessibilityLabel="Amount (THB)" value={draft.amount} placeholder="0.00"
        onChangeText={(value) => change('amount', value)} editable={editable} keyboardType="decimal-pad" maxLength={16} />
      {!draft.original && nameField()}
      <MoneyField colors={colors} label="Category" value={draft.category} placeholder="Required"
        onChangeText={(value) => change('category', value)} editable={editable} maxLength={moneyCategoryLimit} />
      <DayPickerField colors={colors} dateKey={draft.dateKey} disabled={!editable} onChange={(dateKey) => change('dateKey', dateKey)} />
      {draft.original && editable && <MoneyRow colors={colors} label={`Remove ${draft.kind}`} value="›" onPress={() => {
        setError('');
        setConfirmDelete(true);
      }} />}
    </MoneyPage>;
  }

  if (limitDraft) return <MoneyPage key="monthly-limit" colors={colors} action={<MoneyButton colors={colors} primary disabled={saving}
    onPress={() => void saveMonthlyLimit(limitDraft)}>Save monthly limit</MoneyButton>}>
    <MoneyTitle colors={colors} title={`Monthly limit · ${limitDraft.month}`} back={cancelMonthlyLimit}
      right={<MoneyButton colors={colors} disabled={saving} onPress={cancelMonthlyLimit}>Cancel</MoneyButton>} />
    {currentError}
    <MoneyField colors={colors} label="Monthly limit (THB)" value={limitDraft.amount} keyboardType="decimal-pad" maxLength={16}
      editable={!saving} onChangeText={(amount) => { if (!inFlight.current) setLimitDraft({ ...limitDraft, amount }); }} />
    {limitDraft.hasLimit && <MoneyButton colors={colors} disabled={saving} onPress={() => void saveMonthlyLimit(limitDraft, true)}>Clear monthly limit</MoneyButton>}
  </MoneyPage>;

  const categories = <View accessibilityLabel="Spending by category">
    <MoneyHeading colors={colors}>Spending by category</MoneyHeading>
    {spendingByCategory.length === 0 ? <MoneyNotice colors={colors}>No spending yet</MoneyNotice>
      : spendingByCategory.map(([category, satang], index) => <View key={category}>
        <MoneyRow colors={colors} label={category}
          value={`${formatBaht(satang, true)} · ${Math.round(100 * satang / spent)}%`}
          accessibilityLabel={`${category}, ${formatBaht(satang)}`} onPress={() => setSelectedCategory(category)} />
        <View style={[styles.bar, { backgroundColor: colors.currentDay }]}>
          <View style={[styles.bar, { backgroundColor: categoryColor(index), width: `${100 * satang / spent}%` }]} />
        </View>
      </View>)}
  </View>;

  if (selectedCategory !== null) return <MoneyPage key="category" colors={colors} label={`${selectedCategory} transactions`}
    action={<MoneyButton colors={colors} primary onPress={() => openTransaction(selectedCategory)}>Add expense</MoneyButton>}>
    <MoneyTitle colors={colors} title={selectedCategory} back={() => setSelectedCategory(null)}
      right={<MoneyNotice colors={colors}>{periodLabel}</MoneyNotice>} />
    {loadState ?? <>
      <MoneyHeading colors={colors}>{`${formatBaht(summarizeMoney(categoryEntries).spent, true)} spent`}</MoneyHeading>
      {categoryEntries.length ? <TransactionList entries={categoryEntries} colors={colors} showDate categoryDetail onEdit={editTransaction} />
        : <MoneyNotice colors={colors}>No expenses in this category for this period.</MoneyNotice>}
    </>}
  </MoneyPage>;

  if (categoriesOpen) return <MoneyPage key="categories" colors={colors}>
    <MoneyTitle colors={colors} title="Categories" back={() => setCategoriesOpen(false)} />
    {loadState ?? categories}
  </MoneyPage>;

  if (transactionsOpen) return <MoneyPage key="transactions" colors={colors} action={<MoneyButton colors={colors} primary onPress={() => openTransaction()}>Add transaction</MoneyButton>}>
    <MoneyTitle colors={colors} title="Transactions" back={() => setTransactionsOpen(false)} />
    <MoneyHeading colors={colors}>{periodLabel}</MoneyHeading>
    {loadState ?? (entries.length ? <TransactionList entries={entries} colors={colors} showDate={start !== end} onEdit={editTransaction} />
      : <MoneyNotice colors={colors}>No transactions this period.</MoneyNotice>)}
  </MoneyPage>;

  if (pickerYear !== null) return <MoneyPage key="months" colors={colors}>
    <MoneyTitle colors={colors} title="Choose month" back={closeMonthPicker}
      right={<MoneyButton colors={colors} onPress={closeMonthPicker}>Cancel</MoneyButton>} />
    <View style={moneyStyles.line}>
      <MoneyButton colors={colors} label="Previous year" disabled={pickerYear <= 1} onPress={() => setPickerYear(pickerYear - 1)}>‹</MoneyButton>
      <MoneyHeading colors={colors}>{String(pickerYear)}</MoneyHeading>
      <MoneyButton colors={colors} label="Next year" disabled={pickerYear >= 9999} onPress={() => setPickerYear(pickerYear + 1)}>›</MoneyButton>
    </View>
    <View style={styles.monthGrid}>
      {Array.from({ length: 12 }, (_, index) => {
        const id = String(pickerYear).padStart(4, '0') + '-' + String(index + 1).padStart(2, '0');
        const first = id + '-01';
        return <View key={id} style={{ width: compactReport ? '48%' : '32%' }}>
          <MoneyButton colors={colors} selected={month === id} primary={month === id}
            label={moneyDateLabel(first, { month: 'long', year: 'numeric' })}
            onPress={() => chooseMonth(first)}>
            {moneyDateLabel(first, { month: 'short' })}
          </MoneyButton>
        </View>;
      })}
    </View>
    <MoneyButton colors={colors} onPress={() => chooseMonth(today)}>This month</MoneyButton>
  </MoneyPage>;

  if (!report) return <MoneyPage key={month} colors={colors}
    action={<MoneyButton colors={colors} primary onPress={() => openTransaction()}>Add transaction</MoneyButton>}>
    <View style={compactReport ? styles.compactHeader : moneyStyles.line}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Money</Text>
      <View style={[moneyStyles.controls, styles.headerActions]}>
        <MoneyButton colors={colors} outlined onPress={() => setImporting(true)}>Import slips</MoneyButton>
        <OverviewButton colors={colors} open={() => setReport(today)} />
      </View>
    </View>
    <MonthHeader colors={colors} date={date} earlier={earlier} later={later}
      move={movePeriod} choose={openMonthPicker} />
    {loadState ?? <>
      <View accessibilityLabel="Period totals" style={[styles.summary, { borderColor: colors.border }]}>
        <Text style={{ color: colors.muted }}>Monthly spending</Text>
        <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.spent, { color: colors.text, fontSize: compactReport ? 26 : 38 }]}>{formatBaht(spent, true)}</Text>
        <View style={styles.metrics}>
          <Text style={{ color: colors.muted }}>Income {formatBaht(income, true)}</Text>
          <Text style={{ color: colors.muted }}>Net {formatBaht(net, true)}</Text>
        </View>
      </View>
      <MonthBars months={months} rows={rows} colors={colors} compact={compactReport} select={movePeriod} />
    </>}
    <MoneyHeading colors={colors}>Transactions</MoneyHeading>
    {!loadState && <>
      {entries.length ? <MonthEntries entries={entries} colors={colors} onEdit={editTransaction} />
        : <MoneyNotice colors={colors}>No transactions</MoneyNotice>}
    </>}
  </MoneyPage>;

  return <MoneyPage key="report" colors={colors}>
    <MoneyTitle colors={colors} title="Overview" back={() => setReport(null)} />
    <Pressable accessibilityRole="button" accessibilityLabel="Choose month" accessibilityValue={{ text: periodLabel }}
      style={[styles.monthPicker, { backgroundColor: colors.currentDay }]}
      onPress={openMonthPicker}>
      <Text style={{ color: colors.text, fontWeight: '600' }}>{periodLabel}</Text>
      <Text style={{ color: colors.muted }}>⌄</Text>
    </Pressable>
    {loadState ?? <>
      <CategoryRing categories={spendingByCategory} spent={spent} colors={colors} />
      {entries.length === 0 ? <MoneyHeading colors={colors}>No transactions</MoneyHeading> : <>
      <View accessibilityLabel="Period totals">
        {!compactReport && <MoneyHeading colors={colors}>{`Net ${formatBaht(net, true)}`}</MoneyHeading>}
        <MoneyRow colors={colors} label="Income" value={formatBaht(income, !compactReport)} />
        <MoneyRow colors={colors} label="Spending" value={formatBaht(spent, !compactReport)} />
        {compactReport && <MoneyRow colors={colors} label="Net" value={formatBaht(net)} />}
      </View>
      {compactReport ? <MoneyRow colors={colors} label="Categories" value="›" onPress={() => setCategoriesOpen(true)} /> : categories}
      <MoneyRow colors={colors} label="Transactions" value="›" onPress={() => showTransactions()} />
      <SpendingChart entries={entries} start={start} end={end} colors={colors} />
      </>}
    </>}
    {budget}
  </MoneyPage>;
}

function MonthHeader({ colors, date, earlier, later, move, choose }: {
  colors: MoneyColors; date: string; earlier: string | null; later: string | null;
  move: (date: string | null) => void; choose: () => void;
}) {
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.numberActiveTouches === 1 && Math.abs(g.dx) > 16 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_, g) => {
      if (Math.abs(g.dx) > 55 && Math.abs(g.dx) > Math.abs(g.dy) * 2) move(g.dx < 0 ? later : earlier);
    },
  });
  return <View {...swipe.panHandlers} style={moneyStyles.line}>
    <MoneyButton colors={colors} label="Earlier" disabled={!earlier} onPress={() => move(earlier)}>‹</MoneyButton>
    <Pressable style={styles.dateCenter} accessibilityRole="button" accessibilityLabel="Choose month"
      accessibilityValue={{ text: moneyDateLabel(date, { month: 'long', year: 'numeric' }) }} onPress={choose}>
      <Text style={{ color: colors.text, fontSize: 18, fontWeight: '600' }}>
        {moneyDateLabel(date, { month: 'long', year: 'numeric' })}
      </Text>

    </Pressable>
    <MoneyButton colors={colors} label="Later" disabled={!later} onPress={() => move(later)}>›</MoneyButton>
  </View>;
}

function SpendingChart({ entries, start, end, colors }: {
  entries: Transaction[]; start: string; end: string; colors: MoneyColors;
}) {
  const daily = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind === 'expense') daily.set(entry.dateKey, (daily.get(entry.dateKey) ?? 0) + entry.satang);
  }
  const peak = Math.max(...daily.values());
  if (!(peak > 0)) return null;
  const days: string[] = [];
  for (let day = parseLocalDate(start)!; ; day = shiftLocalDay(day, 1)) {
    days.push(localDateKey(day));
    if (localDateKey(day) === end) break;
  }
  const last = days.length - 1;
  const firstMiddle = Math.round(last / 3);
  const secondMiddle = Math.round(last * 2 / 3);
  const firstCenter = 100 * (firstMiddle + 0.5) / days.length;
  const secondCenter = 100 * (secondMiddle + 0.5) / days.length;
  // Center the interior labels under their columns and give the edge labels room to wrap inward.
  const labels = [
    { day: days[0], width: `${firstCenter - 12.5}%`, textAlign: 'left' },
    { day: days[firstMiddle], width: '25%', textAlign: 'center' },
    { day: days[secondMiddle], width: '25%', textAlign: 'center', marginLeft: `${secondCenter - firstCenter - 25}%` },
    { day: days[last], width: `${100 - secondCenter - 12.5}%`, textAlign: 'right' },
  ] as const;
  return <View>
    <Text style={{ color: colors.muted }}>Daily spending</Text>
    <View style={styles.chart}>
      {days.map(day => {
        const amount = daily.get(day) ?? 0;
        const hasTick = labels.some(label => label.day === day);
        return <View key={day} accessible accessibilityLabel={moneyDateLabel(day, shortDate) + ', ' + formatBaht(amount)}
          style={styles.column}>
          <View style={{ backgroundColor: amount ? colors.text : colors.border, borderRadius: 4,
            width: '70%', maxWidth: 24, height: amount ? Math.max(3, 64 * amount / peak) : 1 }} />
          <View testID={hasTick ? `money-spending-tick-${day}` : undefined}
            style={[styles.chartTick, hasTick && { backgroundColor: colors.muted }]} />
        </View>;
      })}
    </View>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.chartDates}>
      {labels.map(({ day, ...style }) => <Text key={day} style={[styles.chartDate, style, { color: colors.muted }]}>
        {moneyDateLabel(day, shortDate)}
      </Text>)}
    </View>
  </View>;
}

function BudgetMeter({ month, budget, colors, onEdit, onRetry }: {
  month: string; budget: MonthlyBudget | null | undefined; colors: MoneyColors;
  onEdit: (limit: number | null) => void; onRetry: () => void;
}) {
  const limit = budget?.limit ?? null;
  const spent = budget?.spent ?? 0;
  const balance = (limit ?? 0) - spent;
  return <View style={moneyStyles.group}>
    <View style={moneyStyles.line}>
      <MoneyHeading colors={colors}>{`Monthly budget · ${month}`}</MoneyHeading>
      {budget && <MoneyButton colors={colors} label={limit === null ? 'Set monthly limit' : 'Edit monthly limit'}
        onPress={() => onEdit(limit)}>{limit === null ? 'Set limit' : 'Edit limit'}</MoneyButton>}
    </View>
    {budget === undefined ? <MoneyNotice colors={colors}>Loading monthly budget…</MoneyNotice>
      : budget === null ? <MoneyButton colors={colors} onPress={onRetry}>Retry loading monthly budget</MoneyButton>
      : limit === null ? <MoneyNotice colors={colors}>No monthly limit set</MoneyNotice> : <>
        <Text style={{ color: colors.text }}>{`${formatBaht(spent)} of ${formatBaht(limit)} spent`}</Text>
        <View accessible={false} style={[styles.bar, { backgroundColor: colors.currentDay }]}>
          <View style={[styles.bar, { backgroundColor: colors.text, width: `${Math.min(spent / limit, 1) * 100}%` }]} />
        </View>
        <MoneyNotice colors={colors}>{`${formatBaht(Math.abs(balance))} ${balance < 0 ? 'over limit' : 'remaining'}`}</MoneyNotice>
      </>}
  </View>;
}

function MonthEntries({ entries, colors, onEdit }: {
  entries: Transaction[]; colors: MoneyColors; onEdit: (entry: Transaction) => void;
}) {
  const days = new Map<string, Transaction[]>();
  for (const row of entries) {
    const group = days.get(row.dateKey);
    if (group) group.push(row);
    else days.set(row.dateKey, [row]);
  }
  return [...days.keys()].sort().reverse().map(day => {
    const items = days.get(day)!;
    const totals = summarizeMoney(items);
    return <View key={day} style={{ marginBottom: 14 }}>
      <View style={[moneyStyles.line, { paddingVertical: 9 }]}>
        <Text accessibilityRole="header" style={{ color: colors.muted, fontWeight: '600' }}>
          {moneyDateLabel(day, { day: 'numeric', month: 'long', year: 'numeric' })}
        </Text>
        <Text accessibilityLabel={`Day net ${totals.net < 0 ? 'negative ' : totals.net > 0 ? 'positive ' : ''}${formatBaht(Math.abs(totals.net), true)}`}
          style={{ color: signedMoneyColor(colors, totals.net) }}>Day net {signedBaht(totals.net)}</Text>
      </View>
      <View style={{ backgroundColor: colors.currentDay, borderRadius: 16, paddingHorizontal: 14, overflow: 'hidden' }}>
        <TransactionList entries={items} colors={colors} showDate={false} onEdit={onEdit} />
      </View>
    </View>;
  });
}

function TransactionList({ entries, colors, showDate, categoryDetail, onEdit }: {
  entries: Transaction[]; colors: MoneyColors; showDate: boolean; categoryDetail?: boolean; onEdit: (entry: Transaction) => void;
}) {
  return entries.map((entry) => {
    const amount = entry.kind === 'income' ? entry.satang : -entry.satang;
    return <MoneyRow key={entry.id} colors={colors}
      label={`${entry.name ?? entry.category}${showDate ? `\n${moneyDateLabel(entry.dateKey, shortDate)}` : entry.name && !categoryDetail ? '\n' + entry.category : ''}`}
      value={categoryDetail ? formatBaht(entry.satang, true) : signedBaht(amount)}
      valueColor={categoryDetail ? undefined : signedMoneyColor(colors, amount)}
      accessibilityLabel={`Edit ${entry.kind}, ${entry.name ? `${entry.name}, ` : ''}${entry.category}, ${formatBaht(entry.satang)}, ${entry.dateKey}`}
      onPress={() => onEdit(entry)} />;
  });
}

const styles = StyleSheet.create({
  selector: { flexDirection: 'row', borderRadius: 16, padding: 4, gap: 4 },
  compactHeader: { alignItems: 'flex-start', gap: 8 },
  headerActions: { maxWidth: '100%', flexShrink: 1, rowGap: 8 },
  option: { flex: 1, justifyContent: 'center' },
  dateCenter: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 12 },
  summary: { paddingVertical: 24, alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  spent: { maxWidth: '100%', flexShrink: 1, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'center' },
  metrics: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', columnGap: 20, rowGap: 6 },
  chart: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 14 },
  chartDates: { flexDirection: 'row', marginTop: 2, marginBottom: 14 },
  chartDate: { fontSize: 12 },
  chartTick: { height: 5, width: 1, marginTop: 2 },
  column: { flex: 1, alignItems: 'center' },
  title: typography.title,
  monthPicker: { minHeight: 44, alignSelf: 'center', alignItems: 'center', flexDirection: 'row', gap: 9, borderRadius: 22, paddingHorizontal: 18 },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12, marginVertical: 24 },
  bar: { borderRadius: 4, height: 5 },
});
