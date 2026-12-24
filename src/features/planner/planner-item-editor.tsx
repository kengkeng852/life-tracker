import { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { localAppointments } from '../../storage/local-appointments';
import { localTasks } from '../../storage/local-tasks';
import type { palettes } from '../../theme/palette';
import { type Appointment, type AppointmentDraft, appointmentTitleLimit, normalizeAppointment } from './appointment';
import { type PlannerTask, type TaskVisibility, normalizeTask, taskTitleLimit, taskVisibilityLabels } from './task';

type Props = {
  selection: { kind: 'event'; item: Appointment | null } | { kind: 'task'; item: PlannerTask | null };
  dateKey: string;
  colors: typeof palettes.ink;
  onClose: () => void;
  onSaved: (dateKey: string) => void;
};

export function PlannerItemEditor({ selection, dateKey, colors, onClose, onSaved }: Props) {
  const { kind, item } = selection;
  const initial = {
    title: item?.title ?? '',
    dateKey: item?.dateKey ?? dateKey,
    time: selection.kind === 'event' ? selection.item?.time ?? '' : '',
    visibility: selection.kind === 'task' ? selection.item?.visibility ?? 'always' : 'always',
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [values, setValues] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const writeInProgress = useRef(false);
  const id = useRef(item?.id);

  function close() {
    if (writeInProgress.current) return;
    if (values.title === initial.title && values.dateKey === initial.dateKey && values.time === initial.time &&
      values.visibility === initial.visibility) {
      onClose();
      return;
    }
    Alert.alert('Discard ' + kind + ' changes?', '', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  }

  async function save() {
    if (writeInProgress.current) return;
    const result = kind === 'event' ? normalizeAppointment(values) : normalizeTask(values);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    writeInProgress.current = true;
    setSaving(true);
    setError('');
    try {
      if ('appointment' in result) {
        id.current ??= await localAppointments.newId();
        await localAppointments.save(id.current, result.appointment, item === null);
        onSaved(result.appointment.dateKey);
      } else {
        id.current ??= await localTasks.newId();
        await localTasks.save(id.current, result.task, item === null);
        onSaved(result.task.dateKey);
      }
    } catch {
      setError('Couldn’t save the ' + kind + '. Try again.');
    } finally {
      writeInProgress.current = false;
      setSaving(false);
    }
  }

  async function deleteTask() {
    if (writeInProgress.current || kind !== 'task' || !item) return;
    writeInProgress.current = true;
    setSaving(true);
    setError('');
    try {
      await localTasks.remove(item.id);
      onSaved(item.dateKey);
    } catch {
      setError('Couldn’t delete the task. Try again.');
    } finally {
      writeInProgress.current = false;
      setSaving(false);
    }
  }

  function cancelDelete() {
    if (writeInProgress.current) return;
    setConfirmDelete(false);
    setError('');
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
    <Modal presentationStyle="pageSheet" onRequestClose={confirmDelete ? cancelDelete : close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {confirmDelete ? 'Delete task?' : (item ? 'Edit ' : 'New ') + kind}
          </Text>
          {confirmDelete ? (
            <Text style={{ color: colors.text }}>{item?.title}</Text>
          ) : (
            <>
              {field('title', kind === 'event' ? 'Event title' : 'Task title',
                kind === 'event' ? 'Event title' : 'Task title', kind === 'event' ? appointmentTitleLimit : taskTitleLimit)}
              {field('dateKey', 'Date (YYYY-MM-DD)', 'YYYY-MM-DD', 10)}
              {kind === 'event' ? field('time', 'Time (HH:MM)', 'HH:MM', 5) : (
                <View>
                  <Text accessibilityRole="header" style={[styles.visibilityLabel, { color: colors.text }]}>Show until</Text>
                  {(Object.keys(taskVisibilityLabels) as TaskVisibility[]).map((visibility) => (
                    <Pressable key={visibility} accessibilityRole="radio" accessibilityLabel={taskVisibilityLabels[visibility]}
                      accessibilityState={{ checked: values.visibility === visibility, disabled: saving }} disabled={saving}
                      onPress={() => {
                        setValues((current) => ({ ...current, visibility }));
                        setError('');
                      }}
                      style={[styles.visibilityOption, { backgroundColor: values.visibility === visibility ? colors.currentDay : colors.background }]}>
                      <Text style={{ color: colors.text }}>{values.visibility === visibility ? '◉' : '○'}</Text>
                      <Text style={[styles.visibilityLabel, { color: colors.text }]}>{taskVisibilityLabels[visibility]}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          )}
          {error ? <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text> : null}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={saving} onPress={confirmDelete ? cancelDelete : close} style={styles.action}>
              <Text style={{ color: colors.text }}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => void (confirmDelete ? deleteTask() : save())}
              style={[styles.action, styles.save, { backgroundColor: saving ? colors.muted : colors.text }]}>
              <Text style={{ color: colors.background, fontWeight: '700' }}>{confirmDelete ? (saving ? 'Deleting…' : 'Confirm delete') : (saving ? 'Saving…' : 'Save')}</Text>
            </Pressable>
          </View>
          {kind === 'task' && item && !confirmDelete && (
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => {
              setError('');
              setConfirmDelete(true);
            }} style={styles.action}>
              <Text style={{ color: colors.text, textDecorationLine: 'underline' }}>Delete task</Text>
            </Pressable>
          )}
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
  visibilityOption: { flexDirection: 'row', alignItems: 'center', columnGap: 10, minHeight: 44, padding: 8, borderRadius: 8 },
  visibilityLabel: { flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  save: { borderRadius: 24, paddingHorizontal: 20, paddingVertical: 8 },
});
