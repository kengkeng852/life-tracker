import { useRef, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { localMoney } from '../../storage/local-money';
import type { palettes } from '../../theme/palette';
import { moneyCategoryLimit, moneyNameLimit, type Transaction } from './transaction';
import { slipExpense } from './slip';
import { selectSlipPhotos, type ReviewedPhoto } from './slip-photos';

type Colors = typeof palettes.ink | typeof palettes.graphite;
const fields = [
  { key: 'name', label: 'Expense name', maxLength: moneyNameLimit, keyboardType: 'default' },
  { key: 'amount', label: 'Amount (THB)', maxLength: 16, keyboardType: 'decimal-pad' },
  { key: 'category', label: 'Category', maxLength: moneyCategoryLimit, keyboardType: 'default' },
] as const;

function duplicateMessage(count: number) {
  return `${count} duplicate ${count === 1 ? 'photo' : 'photos'} skipped.`;
}

export function SlipImport({ initialDate, colors, onClose, onSave }: {
  initialDate: string; colors: Colors; onClose: (refresh: boolean) => void; onSave: (date: string, message: string) => void;
}) {
  const [date, setDate] = useState(initialDate);
  const [photos, setPhotos] = useState<ReviewedPhoto[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [retry, setRetry] = useState(false);
  const working = useRef(false);
  const pending = useRef<Transaction[] | null>(null);

  async function choosePhotos() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const selection = await selectSlipPhotos((current, total) => setProgress(`Reading photo ${current} of ${total}…`));
      if (!selection) return;
      const { reviews, duplicates, unreadable } = selection;
      setPhotos(reviews);
      const notices = [];
      if (duplicates) notices.push(duplicateMessage(duplicates));
      if (unreadable) notices.push(`${unreadable} ${unreadable === 1 ? 'photo could' : 'photos could'} not be opened.`);
      setNotice(notices.join(' '));
    } catch {
      setError('Could not open the selected photos. Try again.');
    } finally {
      working.current = false;
      setBusy(false);
      setProgress('');
    }
  }

  function close() {
    if (!working.current) onClose(pending.current !== null);
  }

  async function save() {
    if (working.current || !photos.length) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      pending.current ??= photos.map((photo, index) => {
        try {
          return slipExpense(photo, date.trim());
        } catch (failure) {
          if (failure instanceof RangeError) throw new RangeError(`Slip ${index + 1}. ${failure.message}`);
          throw failure;
        }
      });
      const added = await localMoney.addSlipExpenses(pending.current);
      const total = pending.current.length;
      const duplicates = total - added;
      const message = retry
        ? `${total} ${total === 1 ? 'expense is' : 'expenses are'} recorded.`
        : `${added} ${added === 1 ? 'expense' : 'expenses'} imported.${duplicates ? ` ${duplicateMessage(duplicates)}` : ''}`;
      onSave(pending.current[0].dateKey, [notice, message].filter(Boolean).join(' '));
    } catch (failure) {
      if (pending.current) {
        setRetry(true);
        setError('Could not confirm the import. Retry this batch or cancel to review your transactions.');
      } else {
        setError(failure instanceof RangeError ? failure.message : 'Could not prepare the import. Try again.');
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const locked = busy || retry;
  return <Modal presentationStyle="pageSheet" onRequestClose={close}>
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.row}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>
          {photos.length ? 'Review payment slips' : 'Import payment slips'}
        </Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={close} style={styles.button}>
          <Text style={{ color: colors.text }}>Cancel import</Text>
        </Pressable>
      </View>
      {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{notice}</Text>}
      {progress !== '' && <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{progress}</Text>}
      {!photos.length ? <>
        <Text style={{ color: colors.muted }}>Choose one or more photos. Kengy reads slip text on your device.</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void choosePhotos()}
          style={[styles.button, { backgroundColor: colors.text }]}>
          <Text style={{ color: colors.background }}>Choose slip photos</Text>
        </Pressable>
      </> : <>
        <Text style={{ color: colors.muted }}>Check the name and amount for each slip. Enter a category before saving.</Text>
        <View style={styles.field}>
          <Text style={{ color: colors.text }}>Date (YYYY-MM-DD)</Text>
          <TextInput accessibilityLabel="Slip date (YYYY-MM-DD)" value={date} onChangeText={setDate} editable={!locked} maxLength={10}
            style={[styles.input, { borderColor: colors.border, color: colors.text }]} />
        </View>
        {photos.map((photo, index) => <View key={photo.id} style={[styles.photo, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <View style={styles.row}>
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{`Slip ${index + 1}`}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove slip ${index + 1}`} style={styles.button} disabled={locked}
              onPress={() => setPhotos((current) => current.filter(({ id }) => id !== photo.id))}>
              <Text style={{ color: colors.text }}>Remove</Text>
            </Pressable>
          </View>
          <Image accessible accessibilityLabel={`Slip ${index + 1} photo`} source={{ uri: photo.uri }} resizeMode="contain" style={styles.image} />
          {photo.recipient ? <Text style={{ color: colors.muted }}>{`Paid to ${photo.recipient}`}</Text> : null}
          {photo.warning && <Text style={{ color: colors.text }}>{photo.warning}</Text>}
          {fields.map(({ key, label, maxLength, keyboardType }) => <View key={key} style={styles.field}>
            <Text style={{ color: colors.text }}>{label}</Text>
            <TextInput accessibilityLabel={`Slip ${index + 1} ${label}`} value={photo[key]} editable={!locked} maxLength={maxLength} keyboardType={keyboardType}
              onChangeText={(value) => setPhotos((current) => current.map((item) => item.id === photo.id ? { ...item, [key]: value } : item))}
              style={[styles.input, { borderColor: colors.border, color: colors.text }]} />
          </View>)}
        </View>)}
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save()}
          style={[styles.button, { backgroundColor: colors.text }]}>
          <Text style={{ color: colors.background }}>{retry ? 'Retry import' : `Save ${photos.length} ${photos.length === 1 ? 'expense' : 'expenses'}`}</Text>
        </Pressable>
      </>}
    </ScrollView>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { padding: 20, paddingBottom: 32, gap: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  heading: { fontSize: 17, fontWeight: '600' },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 22, paddingHorizontal: 14 },
  field: { gap: 5 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  photo: { gap: 8, padding: 12, borderWidth: 1, borderRadius: 8 },
  image: { height: 220, width: '100%' },
});
