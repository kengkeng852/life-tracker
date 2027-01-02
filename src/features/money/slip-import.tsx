import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, Image, StyleSheet, TextInput, View } from 'react-native';

import { DayPickerField } from '../../dates/day-picker';
import { localMoney } from '../../storage/local-money';
import { MoneyButton, MoneyField, MoneyHeading, MoneyNotice, MoneyPage, MoneyRow, MoneyTitle, moneyDateLabel, moneyStyles, type MoneyColors } from './money-ui';
import { reviewSlip, slipExpense } from './slip';
import { selectSlipPhotos, type ReviewedPhoto, type ScanControl, type ScanProgress } from './slip-photos';
import { formatBaht, moneyCategoryLimit, moneyNameLimit, normalizeMoneyCategory, type Transaction } from './transaction';

type PhotoDraft = ReviewedPhoto & { dateKey: string; manual: boolean; pastedText?: string; pasteFailed?: boolean };
const shortDate = { day: 'numeric', month: 'short' } as const;

function PastedSlip({ colors, photo, update }: { colors: MoneyColors; photo: PhotoDraft; update: (fields: Partial<PhotoDraft>) => void }) {
  const text = photo.pastedText ?? '';
  return <>
    <MoneyNotice colors={colors}>In Photos, copy the text on this slip. Paste it here to fill in the name and amount.</MoneyNotice>
    <TextInput accessibilityLabel="Slip text" multiline autoCorrect={false} maxLength={4096} value={text}
      placeholder="Paste slip text" placeholderTextColor={colors.muted}
      style={[styles.paste, { color: colors.text, borderColor: colors.border }]}
      onChangeText={value => update({ pastedText: value, pasteFailed: false })} />
    {photo.pasteFailed && <MoneyNotice colors={colors} alert>No name or amount found. Check the text or enter manually.</MoneyNotice>}
    <MoneyButton colors={colors} disabled={!text.trim()} onPress={() => {
      const review = reviewSlip(photo.id, text);
      update(review.name || review.amount ? { ...review, manual: true } : { pasteFailed: true });
    }}>Use pasted text</MoneyButton>
  </>;
}
type Stage = 'choose' | 'review' | 'category' | 'confirm';
export type ImportReceipt = { dateKey: string; entries: Transaction[]; heading: string; notice: string };

function duplicateMessage(count: number) {
  return `${count} duplicate ${count === 1 ? 'photo' : 'photos'} skipped.`;
}

export function SlipImport({ initialDate, colors, categories, onClose, onManual, onReviewTransactions, onSave }: {
  initialDate: string; colors: MoneyColors; categories: string[]; onClose: () => void;
  onManual: () => void; onReviewTransactions: (entries: readonly Transaction[]) => void; onSave: (receipt: ImportReceipt) => void;
}) {
  const [stage, setStage] = useState<Stage>('choose');
  const [multiple, setMultiple] = useState(false);
  const [photos, setPhotos] = useState<PhotoDraft[]>([]);
  const [index, setIndex] = useState(0);
  const [categoryChoice, setCategoryChoice] = useState('');
  const [customCategory, setCustomCategory] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [manualRequested, setManualRequested] = useState(false);
  const [showPhoto, setShowPhoto] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [retry, setRetry] = useState(false);
  const [exitPrompt, setExitPrompt] = useState<'exit' | 'remove' | null>(null);
  const scan = useRef<ScanControl | null>(null);
  const writing = useRef(false);
  const pending = useRef<Transaction[] | null>(null);
  const amountInput = useRef<ComponentRef<typeof TextInput>>(null);
  const current = photos[index];

  async function choosePhotos(replace = false) {
    if (scan.current || writing.current) return;
    const control: ScanControl = { mode: 'scan' };
    scan.current = control;
    setBusy(true);
    setManualRequested(false);
    setError('');
    try {
      const selection = await selectSlipPhotos(!replace && multiple, control, (status) => {
        if (scan.current === control) setProgress(status);
      });
      if (!selection || scan.current !== control) return;
      const { reviews, duplicates, unreadable } = selection;
      const draft = reviews.map((photo) => ({ ...photo, dateKey: replace && current ? current.dateKey : initialDate, manual: control.mode === 'manual' }));
      const notices = [];
      if (duplicates) notices.push(duplicateMessage(duplicates));
      if (unreadable) notices.push(`${unreadable} ${unreadable === 1 ? 'photo could' : 'photos could'} not be opened.`);
      if (replace) {
        const [photo] = draft;
        if (photo && photos.some((item, position) => position !== index && item.id === photo.id)) notices.push(duplicateMessage(1));
        else if (photo) setPhotos((items) => items.map((item, position) => position === index ? photo : item));
      } else if (draft.length > 0) {
        setPhotos(draft);
        setIndex(0);
        setStage('review');
      }
      if (notices.length > 0 || !replace) setNotice(notices.join(' '));
      setShowPhoto(false);
    } catch {
      if (scan.current === control) setError('Could not open the selected photos. Try again.');
    } finally {
      if (scan.current === control) {
        scan.current = null;
        setBusy(false);
        setProgress(null);
      }
    }
  }

  const cancelScan = useCallback(() => {
    if (!scan.current) return;
    scan.current.mode = 'cancel';
    scan.current.stopRecognition?.();
    scan.current = null;
    setBusy(false);
    setProgress(null);
  }, []);

  function manualScan() {
    if (!scan.current) return;
    scan.current.mode = 'manual';
    scan.current.stopRecognition?.();
    setManualRequested(true);
  }

  const requestClose = useCallback(() => {
    if (writing.current) return;
    cancelScan();
    if (photos.length > 0) setExitPrompt('exit');
    else onClose();
  }, [cancelScan, onClose, photos.length]);

  function confirmExit() {
    if (writing.current) return;
    if (pending.current) {
      onReviewTransactions(pending.current);
    } else if (exitPrompt === 'remove') {
      setPhotos([]);
      setShowPhoto(false);
      setError('');
      setExitPrompt(null);
      setStage('choose');
    } else {
      onClose();
    }
  }

  const back = useCallback(() => {
    if (writing.current) return;
    if (exitPrompt) { setExitPrompt(null); return; }
    if (scan.current) { cancelScan(); return; }
    if (pending.current || stage === 'choose' || (stage === 'review' && index === 0)) { requestClose(); return; }
    setError('');
    setShowPhoto(false);
    if (stage === 'category') setStage('review');
    else if (stage === 'confirm') setStage('review');
    else setIndex(index - 1);
  }, [stage, index, exitPrompt, requestClose, cancelScan]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => subscription.remove();
  }, [back]));

  function updatePhoto(fields: Partial<PhotoDraft>) {
    if (scan.current || writing.current || pending.current) return;
    setPhotos((items) => items.map((item, position) => position === index ? { ...item, ...fields } : item));
  }

  function prepare(photo: PhotoDraft, position: number) {
    try {
      return slipExpense(photo, photo.dateKey.trim());
    } catch (failure) {
      if (failure instanceof RangeError) throw new RangeError(`Slip ${position + 1}. ${failure.message}`);
      throw failure;
    }
  }

  async function save() {
    if (scan.current || writing.current || !photos.length) return;
    setError('');
    writing.current = true;
    setBusy(true);
    setSaving(true);
    try {
      pending.current ??= photos.map(prepare);
      const batch = pending.current;
      const inserted = new Set(await localMoney.recordSlipExpenses(batch));
      let entries = batch.filter((entry) => inserted.has(entry.id));
      if (retry) {
        // A retry may follow a committed batch. Verify the saved details before showing a receipt.
        const dates = [...new Set(batch.map(({ dateKey }) => dateKey))];
        const stored = new Map((await Promise.all(dates.map((day) => localMoney.list(day)))).flat().map((entry) => [entry.id, entry]));
        entries = batch.filter((entry) => {
          const saved = stored.get(entry.id);
          return saved?.dateKey === entry.dateKey && saved.category === entry.category && saved.satang === entry.satang
            && saved.kind === entry.kind && saved.name === entry.name;
        });
      }
      const skipped = batch.length - entries.length;
      const skippedNotice = !skipped ? '' : retry
        ? `${skipped} ${skipped === 1 ? 'slip differs' : 'slips differ'} from the recorded transactions. Review your transactions for current details.`
        : duplicateMessage(skipped);
      const summary = [notice, skippedNotice].filter(Boolean).join(' ');
      onSave({
        dateKey: entries[0]?.dateKey ?? batch[0].dateKey,
        entries, notice: summary,
        heading: `${entries.length} ${entries.length === 1 ? 'expense' : 'expenses'} ${retry ? 'recorded' : 'added'}`,
      });
    } catch (failure) {
      if (pending.current) {
        setRetry(true);
        setError('Could not confirm the import. Retry this batch or cancel to check your transactions.');
      } else {
        setError(failure instanceof RangeError ? failure.message : 'Could not prepare the import. Try again.');
      }
    } finally {
      writing.current = false;
      setBusy(false);
      setSaving(false);
    }
  }

  function advance() {
    if (photos.length === 1) { void save(); return; }
    setError('');
    try {
      prepare(current, index);
      if (index < photos.length - 1) {
        setIndex(index + 1);
        setShowPhoto(false);
      } else {
        const invalid = photos.findIndex((photo, position) => {
          try { prepare(photo, position); return false; } catch { return true; }
        });
        if (invalid >= 0) {
          setIndex(invalid);
          prepare(photos[invalid], invalid);
        }
        setStage('confirm');
      }
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message : 'Could not prepare the import. Try again.');
    }
  }

  function removePhoto() {
    if (scan.current || writing.current || pending.current) return;
    if (photos.length === 1) { setExitPrompt('remove'); return; }
    const remaining = photos.filter(({ id }) => id !== current.id);
    setPhotos(remaining);
    setIndex(Math.max(0, Math.min(index, remaining.length - 1)));
    setShowPhoto(false);
    setError('');
  }

  function previewCategory() {
    setCategoryChoice(current.category);
    setCustomCategory(false);
    setStage('category');
    setError('');
  }

  function applyCategory() {
    const category = normalizeMoneyCategory(categoryChoice);
    if (!category || category.length > moneyCategoryLimit) {
      setError('Enter a category of 1 to 64 characters.');
      return;
    }
    updatePhoto({ category });
    setStage('review');
    setError('');
  }

  const cancel = <MoneyButton colors={colors} label="Cancel import" disabled={saving} onPress={requestClose}>Cancel</MoneyButton>;
  const feedback = <>
    {error !== '' && <MoneyNotice colors={colors} alert>{error}</MoneyNotice>}
    {notice !== '' && <MoneyNotice colors={colors}>{notice}</MoneyNotice>}
  </>;

  if (exitPrompt) {
    const keepEditing = () => setExitPrompt(null);
    return <MoneyPage key="confirm-import-exit" colors={colors}
      action={<MoneyButton colors={colors} primary onPress={keepEditing}>Keep editing</MoneyButton>}>
      <MoneyTitle colors={colors} title={retry ? 'Check imported transactions?' : 'Discard slip review?'} back={keepEditing} />
      <MoneyNotice colors={colors}>{retry ? 'Some expenses may already be saved. Check the transactions for the dates in this batch.'
        : 'The slip details you reviewed or entered will be lost.'}</MoneyNotice>
      <MoneyButton colors={colors} onPress={confirmExit}>{retry ? 'View transactions' : 'Discard'}</MoneyButton>
    </MoneyPage>;
  }

  if (progress) {
    const { completed, total, phase } = progress;
    const scanning = phase === 'scanning';
    return <MoneyPage key="scan" colors={colors} action={<MoneyButton colors={colors} primary onPress={manualScan}
      disabled={manualRequested}>Enter manually</MoneyButton>}>
      <MoneyTitle colors={colors} title="Scanning slips" back={cancelScan} right={cancel} />
      <MoneyHeading colors={colors}>{manualRequested ? 'Preparing manual review' : scanning ? `${completed} of ${total} scanned` : 'Preparing photos'}</MoneyHeading>
      {Array.from({ length: total }, (_, position) => <MoneyRow key={position} colors={colors}
        label={`Slip ${position + 1}`} value={position < completed ? 'Ready' : position === completed ? scanning ? 'Scanning…' : 'Opening…' : 'Waiting'} />)}
      <MoneyNotice colors={colors}>No expenses saved yet.</MoneyNotice>
    </MoneyPage>;
  }

  if (stage === 'choose' || !current) return <MoneyPage key="pick" colors={colors} action={<MoneyButton colors={colors}
    primary disabled={busy} onPress={() => void choosePhotos()}>Open Photos</MoneyButton>}>
    <MoneyTitle colors={colors} title="Import slips" back={back} right={cancel} />
    <MoneyHeading colors={colors}>Choose from Photos</MoneyHeading>
    <MoneyNotice colors={colors}>Select one or more payment slips. Text recognition runs on your device.</MoneyNotice>
    <MoneyRow colors={colors} selected={!multiple} label="Single photo" value={!multiple ? '●' : '›'} onPress={() => setMultiple(false)} />
    <MoneyRow colors={colors} selected={multiple} label="Multiple photos" value={multiple ? '●' : '›'} onPress={() => setMultiple(true)} />
    <MoneyNotice colors={colors}>Review each entry before saving.</MoneyNotice>
    {feedback}
    {!busy && <MoneyRow colors={colors} label="Enter expense manually" value="›" onPress={onManual} />}
  </MoneyPage>;

  if (stage === 'category') {
    const choices = [...new Set(['Food', 'Travel', 'Shopping', 'Other', ...categories, ...(current.category ? [current.category] : [])])];
    return <MoneyPage key="choose-category" colors={colors} action={<MoneyButton colors={colors} primary
      disabled={!categoryChoice.trim()} onPress={applyCategory}>Use selected category</MoneyButton>}>
      <MoneyTitle colors={colors} title="Select category" back={back} right={cancel} />
      <MoneyNotice colors={colors}>Choose a category for this expense.</MoneyNotice>
      {feedback}
      {choices.map((category) => <MoneyRow key={category} colors={colors} label={category}
        selected={!customCategory && categoryChoice === category} value={!customCategory && categoryChoice === category ? 'Selected' : '○'}
        onPress={() => { setCategoryChoice(category); setCustomCategory(false); }} />)}
      {customCategory ? <MoneyField colors={colors} label="Custom category" value={categoryChoice} maxLength={moneyCategoryLimit} onChangeText={setCategoryChoice} />
        : <MoneyRow colors={colors} label="Enter custom category" value="›" onPress={() => { setCategoryChoice(''); setCustomCategory(true); }} />}
    </MoneyPage>;
  }

  if (stage === 'confirm') {
    const entries = photos.map(prepare);
    return <MoneyPage key="batch-review" colors={colors} action={<MoneyButton colors={colors} primary disabled={busy} onPress={() => void save()}>
      {retry ? 'Retry import' : `Save ${entries.length} expenses`}
    </MoneyButton>}>
      <MoneyTitle colors={colors} title="Review expenses" back={back} right={<View style={moneyStyles.controls}>
        {!retry && <MoneyButton colors={colors} disabled={busy} onPress={() => { setIndex(0); setStage('review'); }}>Edit</MoneyButton>}
        {cancel}
      </View>} />
      <MoneyHeading colors={colors}>{`${entries.length} slips · ${formatBaht(entries.reduce((sum, entry) => sum + entry.satang, 0), true)}`}</MoneyHeading>
      {feedback}
      {entries.map((entry, position) => <View key={entry.id}>
        <MoneyRow colors={colors} label={entry.name ?? entry.category} value={formatBaht(entry.satang, true)}
          accessibilityLabel={`Edit slip ${position + 1}, ${entry.name}, ${formatBaht(entry.satang, true)}, ${entry.category}, ${moneyDateLabel(entry.dateKey, shortDate)}`}
          onPress={busy || retry ? undefined : () => { setIndex(position); setStage('review'); }} />
        <MoneyNotice colors={colors}>{`${entry.category} · ${moneyDateLabel(entry.dateKey, shortDate)}`}</MoneyNotice>
      </View>)}
    </MoneyPage>;
  }

  if (!current.manual && current.warning && !current.name && !current.amount) return <MoneyPage key="scan-failed" colors={colors}
    action={<MoneyButton colors={colors} primary disabled={busy} onPress={() => updatePhoto({ manual: true })}>Enter manually</MoneyButton>}>
    <MoneyTitle colors={colors} title="Scan failed" back={back} right={cancel} />
    <MoneyHeading colors={colors}>Couldn’t read this slip</MoneyHeading>
    <MoneyNotice colors={colors}>Automatic scanning needs a Kengy build with text recognition. Expo Go can use copied text.</MoneyNotice>
    <PastedSlip colors={colors} photo={current} update={updatePhoto} />
    <MoneyRow colors={colors} label="Choose another photo" value="›" onPress={busy ? undefined : () => void choosePhotos(true)} />
    {feedback}
  </MoneyPage>;

  const missing = !current.name.trim() || !current.amount.trim();
  const suffix = `Slip ${index + 1}`;
  const locked = busy || retry;
  const buttonLabel = retry ? 'Retry import' : !current.amount ? 'Edit amount'
    : photos.length === 1 ? 'Save expense' : index === photos.length - 1 ? 'Review expenses' : 'Next slip';
  return <MoneyPage key={current.id} colors={colors} action={<MoneyButton colors={colors} primary disabled={busy} onPress={() => {
    if (!retry && !current.amount) { amountInput.current?.focus(); return; }
    advance();
  }}>{buttonLabel}</MoneyButton>}>
    <MoneyTitle colors={colors} title={missing ? 'Missing details' : 'Review slip'} back={back} right={cancel} />
    <MoneyHeading colors={colors}>{photos.length === 1 ? 'Single photo' : `${suffix} of ${photos.length}`}</MoneyHeading>
    {feedback}
    {photos.length > 1 && <>
      <MoneyRow colors={colors} label="Note" value={current.note || 'None'} />
      <MoneyRow colors={colors} label="Recipient" value={current.recipient || 'None'} />
    </>}
    <MoneyField colors={colors} label={photos.length === 1 ? 'Name' : 'Expense name'} accessibilityLabel={`${suffix} Expense name`}
      value={current.name} editable={!locked} maxLength={moneyNameLimit} placeholder="Required" onChangeText={(name) => updatePhoto({ name })} />
    <MoneyField colors={colors} label="Amount" accessibilityLabel={`${suffix} Amount (THB)`} value={current.amount}
      ref={amountInput} editable={!locked} maxLength={16} placeholder="Required" keyboardType="decimal-pad" onChangeText={(amount) => updatePhoto({ amount })} />
    <MoneyRow colors={colors} label="Category" value={current.category || 'Required'}
      accessibilityLabel={current.category ? `Choose category, ${current.category}` : 'Choose category'} onPress={locked ? undefined : previewCategory} />
    <DayPickerField colors={colors} accessibilityLabel={`${suffix} Date`} dateKey={current.dateKey}
      disabled={locked} onChange={(dateKey) => updatePhoto({ dateKey })} />
    {missing && <MoneyNotice colors={colors}>{current.amount ? 'Enter an expense name to continue.' : 'Enter the paid amount to continue.'}</MoneyNotice>}
    <MoneyButton colors={colors} onPress={() => setShowPhoto(!showPhoto)}>{showPhoto ? 'Hide slip photo' : 'Show slip photo'}</MoneyButton>
    {showPhoto && <Image accessible accessibilityLabel={`${suffix} photo`} source={{ uri: current.uri }} resizeMode="contain" style={styles.image} />}
    {!locked && <MoneyButton colors={colors} label={`Remove slip ${index + 1}`} onPress={removePhoto}>Remove slip</MoneyButton>}
  </MoneyPage>;
}

const styles = StyleSheet.create({
  paste: { minHeight: 88, maxHeight: 160, borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 16 },
  image: { height: 220, width: '100%' },
});
