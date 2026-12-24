import { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { localAppointments } from '../../storage/local-appointments';
import type { palettes } from '../../theme/palette';
import { type Appointment, type AppointmentDraft, appointmentTitleLimit, normalizeAppointment } from './appointment';

type Props = {
  appointment: Appointment | null;
  dateKey: string;
  colors: typeof palettes.ink;
  onClose: () => void;
  onSaved: (dateKey: string) => void;
};

export function AppointmentEditor({ appointment, dateKey, colors, onClose, onSaved }: Props) {
  const initial = appointment ?? { title: '', dateKey, time: '' };
  const [values, setValues] = useState<AppointmentDraft>(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const writeInProgress = useRef(false);
  const id = useRef(appointment?.id);

  function close() {
    if (writeInProgress.current) return;
    if (values.title === initial.title && values.dateKey === initial.dateKey && values.time === initial.time) {
      onClose();
      return;
    }
    Alert.alert('Discard event changes?', '', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  }

  async function save() {
    if (writeInProgress.current) return;
    const result = normalizeAppointment(values);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    writeInProgress.current = true;
    setSaving(true);
    setError('');
    try {
      id.current ??= await localAppointments.newId();
      await localAppointments.save(id.current, result.appointment, appointment === null);
      onSaved(result.appointment.dateKey);
    } catch {
      setError('Couldn’t save the event. Try again.');
    } finally {
      writeInProgress.current = false;
      setSaving(false);
    }
  }

  function field(key: keyof AppointmentDraft, label: string, placeholder: string, maxLength: number) {
    return (
      <View style={styles.field}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={values[key]} editable={!saving}
          autoCapitalize={key === 'title' ? 'sentences' : 'none'} autoCorrect={key === 'title'}
          placeholder={placeholder} placeholderTextColor={colors.muted} maxLength={maxLength}
          onChangeText={(value) => {
            setValues((current) => ({ ...current, [key]: value }));
            setError('');
          }}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      </View>
    );
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {appointment ? 'Edit event' : 'New event'}
          </Text>
          {field('title', 'Event title', 'Event title', appointmentTitleLimit)}
          {field('dateKey', 'Date (YYYY-MM-DD)', 'YYYY-MM-DD', 10)}
          {field('time', 'Time (HH:MM)', 'HH:MM', 5)}
          {error ? <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text> : null}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={saving} onPress={close} style={styles.action}>
              <Text style={{ color: colors.text }}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save()}
              style={[styles.action, styles.save, { backgroundColor: saving ? colors.muted : colors.text }]}>
              <Text style={{ color: colors.background, fontWeight: '700' }}>{saving ? 'Saving…' : 'Save'}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, gap: 16 },
  title: { fontSize: 24, fontWeight: '700' },
  field: { gap: 6 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  save: { borderRadius: 24, paddingHorizontal: 20, paddingVertical: 8 },
});
