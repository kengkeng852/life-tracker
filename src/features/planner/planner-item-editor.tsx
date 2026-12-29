import { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { localAppointments } from '../../storage/local-appointments';
import { localTasks } from '../../storage/local-tasks';
import type { palettes } from '../../theme/palette';
import { useSyncEdit } from '../backup/restore-context';
import { type Appointment, type AppointmentDraft, appointmentTitleLimit, normalizeAppointment } from './appointment';
import { type PlannerTask, type TaskVisibility, normalizeChecklist, normalizeTask, officeMorningTasks,
  oneTimeConversionError, taskTitleLimit, taskVisibilityLabels, taskWeekdayOrder, taskWeekdays, workweekMask } from './task';

type Props = {
  selection: { kind: 'event'; item: Appointment | null } | { kind: 'task'; item: PlannerTask | null } | { kind: 'preset'; item: null };
  dateKey: string;
  colors: typeof palettes.ink;
  onClose: () => void;
  onSaved: (dateKey: string) => void;
};

export function PlannerItemEditor({ selection, dateKey, colors, onClose, onSaved }: Props) {
  useSyncEdit('planner', true);
  const { kind, item } = selection;
  const isChecklist = kind === 'preset';
  const itemName = isChecklist ? 'checklist' : kind;
  const deletesSeries = selection.kind === 'task' && Boolean(selection.item?.weekdayMask);
  const deleteLabel = deletesSeries ? 'Delete series' : 'Delete ' + itemName;
  const initial = {
    title: item?.title ?? '',
    dateKey: item?.dateKey ?? dateKey,
    time: selection.kind === 'event' ? selection.item?.time ?? '' : '',
    weekdayMask: isChecklist ? workweekMask : selection.kind === 'task' ? selection.item?.weekdayMask ?? 0 : 0,
    visibility: selection.kind === 'task' ? selection.item?.visibility ?? 'always' : 'always',
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [template, setTemplate] = useState<'office' | 'custom' | null>(null);
  const [retryingChecklist, setRetryingChecklist] = useState(false);
  const [values, setValues] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const writeInProgress = useRef(false);
  const id = useRef(item?.id);
  const editingLocked = saving || retryingChecklist;
  const submitLabel = confirmDelete ? (deletesSeries ? 'Confirm delete series' : 'Confirm delete') : retryingChecklist ? 'Retry save' : 'Save';

  function close() {
    if (writeInProgress.current) return;
    if (values.title === initial.title && values.dateKey === initial.dateKey && values.time === initial.time &&
      values.visibility === initial.visibility && values.weekdayMask === initial.weekdayMask) {
      onClose();
      return;
    }
    Alert.alert('Discard ' + itemName + ' changes?', '', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  }

  async function save() {
    if (writeInProgress.current) return;
    const result = isChecklist ? normalizeChecklist(values) : kind === 'event' ? normalizeAppointment(values) : normalizeTask(values);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    if (isChecklist) setRetryingChecklist(true);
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
        if (isChecklist) await localTasks.saveChecklist(id.current, values);
        else await localTasks.save(id.current, result.task, item === null);
        onSaved(result.firstDateKey);
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes(oneTimeConversionError)
        ? oneTimeConversionError
        : 'Couldn’t save the ' + itemName + '. Try again.');
    } finally {
      writeInProgress.current = false;
      setSaving(false);
    }
  }

  async function deleteItem() {
    if (writeInProgress.current || !item) return;
    writeInProgress.current = true;
    setSaving(true);
    setError('');
    try {
      const storage = kind === 'event' ? localAppointments : localTasks;
      await storage.remove(item.id);
      onSaved(item.dateKey);
    } catch {
      setError('Couldn’t delete the ' + itemName + '. Try again.');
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

  function field(key: keyof AppointmentDraft, label: string, placeholder: string, maxLength?: number, multiline = false) {
    return (
      <View style={styles.field}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={values[key]} editable={!editingLocked} multiline={multiline}
          autoCapitalize={key === 'title' ? 'sentences' : 'none'} autoCorrect={key === 'title'}
          placeholder={placeholder} placeholderTextColor={colors.muted} maxLength={maxLength}
          onChangeText={(value) => {
            setValues((current) => ({ ...current, [key]: value }));
            setError('');
          }}
          style={[styles.input, multiline && styles.multiline, { color: colors.text, borderColor: colors.border }]} />
      </View>
    );
  }

  function chooseTemplate(choice: 'office' | 'custom') {
    setTemplate(choice);
    setValues((current) => ({ ...current, title: choice === 'office' ? officeMorningTasks.join('\n') : '' }));
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={confirmDelete ? cancelDelete : close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {confirmDelete ? deleteLabel + '?' : isChecklist && !template ? 'Checklist preset' : (item ? 'Edit ' : 'New ') + itemName}
          </Text>
          {isChecklist && !template ? (
            <>
              <Text style={{ color: colors.muted }}>Choose a checklist to repeat.</Text>
              <Pressable accessibilityRole="button" style={styles.action} onPress={() => chooseTemplate('office')}>
                <Text style={{ color: colors.text }}>Office morning</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.action} onPress={() => chooseTemplate('custom')}>
                <Text style={{ color: colors.text }}>Custom checklist</Text>
              </Pressable>
            </>
          ) : confirmDelete ? (
            <>
              <Text style={{ color: colors.text }}>{item?.title}</Text>
              {deletesSeries && <Text style={{ color: colors.text }}>This deletes the repeating task and all its saved check-ins.</Text>}
            </>
          ) : (
            <>
              {isChecklist ? field('title', 'One task per line', 'One task per line', undefined, true)
                : field('title', kind === 'event' ? 'Event title' : 'Task title',
                  kind === 'event' ? 'Event title' : 'Task title', kind === 'event' ? appointmentTitleLimit : taskTitleLimit)}
              {field('dateKey', 'Date (YYYY-MM-DD)', 'YYYY-MM-DD', 10)}
              {kind === 'event' ? field('time', 'Time (HH:MM)', 'HH:MM', 5) : (
                <View>
                  <Text accessibilityRole="header" style={{ color: colors.text }}>Repeat on</Text>
                  <View style={styles.weekdays}>
                    {taskWeekdayOrder.map((index) => {
                      const day = taskWeekdays[index];
                      const bit = 1 << index;
                      const checked = (values.weekdayMask & bit) !== 0;
                      return (
                        <Pressable key={day} accessibilityRole="checkbox" accessibilityLabel={day}
                          accessibilityState={{ checked, disabled: editingLocked }} disabled={editingLocked}
                          onPress={() => {
                            setValues((current) => ({ ...current, weekdayMask: current.weekdayMask ^ bit }));
                            setError('');
                          }}
                          style={[styles.weekday, { borderColor: colors.border,
                            backgroundColor: checked ? colors.text : colors.background }]}>
                          <Text style={{ color: checked ? colors.background : colors.text }}>{day.slice(0, 3)}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text accessibilityRole="header" style={[styles.visibilityLabel, { color: colors.text }]}>Show until</Text>
                  {(Object.keys(taskVisibilityLabels) as TaskVisibility[]).map((visibility) => (
                    <Pressable key={visibility} accessibilityRole="radio" accessibilityLabel={taskVisibilityLabels[visibility]}
                      accessibilityState={{ checked: values.visibility === visibility, disabled: editingLocked }} disabled={editingLocked}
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
            {(!isChecklist || template) && (
              <Pressable accessibilityRole="button" disabled={saving} onPress={() => void (confirmDelete ? deleteItem() : save())}
                style={[styles.action, styles.save, { backgroundColor: saving ? colors.muted : colors.text }]}>
                <Text style={{ color: colors.background, fontWeight: '700' }}>
                  {saving ? (confirmDelete ? 'Deleting…' : 'Saving…') : submitLabel}
                </Text>
              </Pressable>
            )}
          </View>
          {item && !confirmDelete && (
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => {
              setError('');
              setConfirmDelete(true);
            }} style={styles.action}>
              <Text style={{ color: colors.text, textDecorationLine: 'underline' }}>{deleteLabel}</Text>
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
  multiline: { minHeight: 110, textAlignVertical: 'top' },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 8 },
  weekday: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderRadius: 10 },
  visibilityOption: { flexDirection: 'row', alignItems: 'center', columnGap: 10, minHeight: 44, padding: 8, borderRadius: 8 },
  visibilityLabel: { flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  save: { borderRadius: 24, paddingHorizontal: 20, paddingVertical: 8 },
});
