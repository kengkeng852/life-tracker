import { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { typography } from '../../theme/foundations';
import { localDateKey, parseLocalDate } from '../../dates/local-date';
import { localAppointments } from '../../storage/local-appointments';
import { localTasks } from '../../storage/local-tasks';
import type { palettes } from '../../theme/palette';
import { useSyncEdit } from '../backup/restore-context';
import { type Appointment, appointmentTitleLimit, normalizeAppointment } from './appointment';
import { PlannerAction, PlannerMonth, PlannerWeek, plannerDateCaption, plannerDateLabel } from './planner-calendar';
import { type PlannerTask, type TaskVisibility, normalizeChecklist, normalizeTask, officeMorningTasks,
  oneTimeConversionError, taskTitleLimit, taskVisibilityLabels, taskWeekdayOrder, taskWeekdays, workweekMask } from './task';

type Props = {
  selection: { kind: 'event'; item: Appointment | null } | { kind: 'task'; item: PlannerTask | null } | { kind: 'preset'; item: null };
  dateKey: string;
  colors: typeof palettes.ink;
  onClose: () => void;
  onSaved: (dateKey: string, rescheduled?: boolean, removed?: boolean) => void;
};

type Template = 'office' | 'custom';

export function PlannerItemEditor({ selection, dateKey, colors, onClose, onSaved }: Props) {
  useSyncEdit('planner', true);
  const { item } = selection;
  const initial = {
    title: item?.title ?? '',
    dateKey: item?.dateKey ?? dateKey,
    time: selection.kind === 'event' ? selection.item?.time ?? '' : '',
    endTime: selection.kind === 'event' ? selection.item?.endTime ?? '' : '',
    weekdayMask: selection.kind === 'task' ? selection.item?.weekdayMask ?? 0 : 0,
    visibility: selection.kind === 'task' ? selection.item?.visibility ?? 'always' : 'always',
  };
  const taskDraft = useRef<{ values: typeof initial; repeat: boolean } | null>(null);
  const presetInitial = useRef<typeof initial | null>(null);
  const [usePreset, setUsePreset] = useState(selection.kind === 'preset');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [template, setTemplate] = useState<Template | null>(null);
  const [editChecklist, setEditChecklist] = useState(false);
  const [showVisibility, setShowVisibility] = useState(false);
  const [retryingChecklist, setRetryingChecklist] = useState(false);
  const [values, setValues] = useState(initial);
  const [repeat, setRepeat] = useState(Boolean(initial.weekdayMask));
  const [calendar, setCalendar] = useState(false);
  const [typedDate, setTypedDate] = useState('');
  const [reschedule, setReschedule] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const writeInProgress = useRef(false);
  const id = useRef(item?.id);
  const kind = usePreset ? 'preset' : selection.kind;
  const itemName = usePreset ? 'checklist' : kind;
  const deletesSeries = selection.kind === 'task' && Boolean(selection.item?.weekdayMask);
  const deleteLabel = deletesSeries ? 'Delete series' : 'Delete ' + itemName;
  const editingLocked = saving || retryingChecklist;
  const contextDate = parseLocalDate(dateKey);
  const picked = parseLocalDate(values.dateKey) ?? contextDate;
  const moveDay = picked?.toLocaleDateString(undefined, { weekday: 'long' });
  const heading = confirmDelete ? deleteLabel + '?' : calendar ? 'Choose date' : usePreset ?
    (template === 'office' ? 'Office morning' : template === 'custom' ? 'Custom checklist' : 'Presets')
    : reschedule ? 'Reschedule' : item ? 'Edit ' + itemName : repeat ? 'Recurring task' : 'New ' + itemName;
  const submitText = confirmDelete ? (deletesSeries ? 'Confirm delete series' : 'Confirm delete')
    : retryingChecklist ? 'Retry save' : usePreset ? 'Apply preset' : reschedule && moveDay ? 'Move to ' + moveDay
    : kind === 'task' ? 'Save task' : item ? 'Save changes' : 'Add event';

  function sameValues(baseline: typeof initial) {
    return (Object.keys(baseline) as (keyof typeof initial)[]).every((key) => values[key] === baseline[key]);
  }

  function close() {
    if (writeInProgress.current) return;
    if (sameValues(initial)) {
      onClose();
      return;
    }
    Alert.alert('Discard ' + itemName + ' changes?', '', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  }

  function back() {
    if (writeInProgress.current) return;
    if (calendar) {
      setCalendar(false);
      setError('');
    } else if (confirmDelete) {
      setConfirmDelete(false);
      setError('');
    } else if (reschedule) {
      setReschedule(false);
      setError('');
    } else if (usePreset && template && !retryingChecklist) {
      const closePreview = () => {
        setTemplate(null);
        setEditChecklist(false);
        setValues(initial);
        setRepeat(Boolean(initial.weekdayMask));
        setError('');
      };
      if (presetInitial.current && !sameValues(presetInitial.current)) {
        Alert.alert('Discard checklist changes?', '', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Discard', style: 'destructive', onPress: closePreview },
        ]);
      } else {
        closePreview();
      }
    } else if (usePreset && taskDraft.current && !retryingChecklist) {
      setValues(taskDraft.current.values);
      setRepeat(taskDraft.current.repeat);
      taskDraft.current = null;
      setUsePreset(false);
      setError('');
    } else {
      close();
    }
  }

  async function save() {
    if (writeInProgress.current) return;
    if (repeat && !values.weekdayMask && kind !== 'event') {
      setError('Choose at least one repeat day.');
      return;
    }
    const result = usePreset ? normalizeChecklist(values) : kind === 'event' ? normalizeAppointment(values) : normalizeTask(values);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    if (usePreset) setRetryingChecklist(true);
    writeInProgress.current = true;
    setSaving(true);
    setError('');
    try {
      if ('appointment' in result) {
        id.current ??= await localAppointments.newId();
        await localAppointments.save(id.current, result.appointment, item === null);
        onSaved(result.appointment.dateKey, reschedule);
      } else {
        id.current ??= await localTasks.newId();
        if (usePreset) await localTasks.saveChecklist(id.current, values);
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
      onSaved(item.dateKey, false, true);
    } catch {
      setError('Couldn’t delete the ' + itemName + '. Try again.');
    } finally {
      writeInProgress.current = false;
      setSaving(false);
    }
  }

  function changeString(key: 'title' | 'dateKey' | 'time' | 'endTime', value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setError('');
  }

  function applyDate(day: Date) {
    changeString('dateKey', localDateKey(day));
    setCalendar(false);
  }

  function dateField(label: string) {
    return (
      <View style={[styles.field, { borderColor: colors.border }]}>
        <Text style={[styles.fieldLabel, { color: colors.text }]}>{label}</Text>
        <PlannerAction label="Choose date" value={picked ? plannerDateLabel(picked) : values.dateKey}
          colors={colors} disabled={editingLocked} onPress={() => {
          setTypedDate(values.dateKey);
          setCalendar(true);
        }}>
          {picked?.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) ?? values.dateKey}
        </PlannerAction>
      </View>
    );
  }

  function field(key: 'title' | 'time' | 'endTime', label: string, accessibilityLabel: string,
    placeholder: string, maxLength?: number, multiline = false) {
    return (
      <View style={[multiline ? styles.multiField : styles.field, { borderColor: colors.border }]}>
        <Text style={[styles.fieldLabel, { color: colors.text }]}>{label}</Text>
        <View style={styles.inputArea}>
          <TextInput accessibilityLabel={accessibilityLabel} value={values[key]} editable={!editingLocked} multiline={multiline}
            autoCapitalize={key === 'title' ? 'sentences' : 'none'} autoCorrect={key === 'title'}
            placeholder={placeholder} placeholderTextColor={colors.muted} maxLength={maxLength}
            onChangeText={(value) => changeString(key, value)}
            style={[styles.input, multiline && styles.multiline, { color: colors.text }]} />
        </View>
      </View>
    );
  }

  function chooseTemplate(choice: Template) {
    const preset = { ...initial, title: choice === 'office' ? officeMorningTasks.join('\n') : '', weekdayMask: workweekMask };
    presetInitial.current = preset;
    setTemplate(choice);
    setRepeat(true);
    setShowVisibility(false);
    setValues(preset);
  }

  function changeRepeat(value: boolean) {
    if (repeat === value) return;
    setRepeat(value);
    setValues((current) => ({ ...current, weekdayMask: 0 }));
    setError('');
  }

  function repeatFields() {
    return (
      <>
        {!usePreset && (
          <View style={[styles.segments, { backgroundColor: colors.currentDay }]}>
            {[false, true].map((selectedDays) => {
              const checked = repeat === selectedDays;
              return (
                <Pressable key={String(selectedDays)} accessibilityRole="radio" accessibilityState={{ checked, disabled: editingLocked }}
                  disabled={editingLocked} onPress={() => changeRepeat(selectedDays)}
                  style={[styles.segment, checked && { backgroundColor: colors.text }]}>
                  <Text style={[styles.segmentLabel, { color: checked ? colors.background : colors.text }]}>
                    {selectedDays ? 'Selected days' : 'Once'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {repeat && (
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
                  style={[styles.weekday, { backgroundColor: checked ? colors.text : colors.currentDay }]}>
                  <Text style={[styles.segmentLabel, { color: checked ? colors.background : colors.text }]}>{day.slice(0, 3)}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <Text style={{ color: colors.muted }}>
          {repeat ? 'Each scheduled day has its own completion.' : values.visibility === 'always'
            ? 'If unfinished, this task carries forward with its original date.' : 'This task is visible within the selected period.'}
        </Text>
        <PlannerAction colors={colors} label="Show until" value={taskVisibilityLabels[values.visibility]} disabled={editingLocked}
          onPress={() => setShowVisibility((value) => !value)}>{taskVisibilityLabels[values.visibility]}</PlannerAction>
        {showVisibility && (Object.keys(taskVisibilityLabels) as TaskVisibility[]).map((visibility) => (
          <Pressable key={visibility} accessibilityRole="radio" accessibilityLabel={taskVisibilityLabels[visibility]}
            accessibilityState={{ checked: values.visibility === visibility, disabled: editingLocked }} disabled={editingLocked}
            onPress={() => {
              setValues((current) => ({ ...current, visibility }));
              setShowVisibility(false);
              setError('');
            }}
            style={[styles.visibilityOption, { backgroundColor: values.visibility === visibility ? colors.currentDay : colors.background }]}>
            <Text style={{ color: colors.text }}>{taskVisibilityLabels[visibility]}</Text>
          </Pressable>
        ))}
      </>
    );
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={back}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <View style={styles.bar}>
            <PlannerAction colors={colors} label="Back" disabled={saving} onPress={back}>{'‹ Back'}</PlannerAction>
            {contextDate && <Text style={[styles.fieldLabel, { color: colors.muted }]}>{plannerDateCaption(contextDate)}</Text>}
          </View>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{heading}</Text>
          {calendar && picked ? (
            <>
              <PlannerMonth colors={colors} date={picked} onSelect={applyDate} />
              <View style={[styles.field, { borderColor: colors.border }]}>
                <TextInput accessibilityLabel="Date (YYYY-MM-DD)" value={typedDate} autoCorrect={false}
                  maxLength={10} placeholder="YYYY-MM-DD" placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text }]} onChangeText={(value) => {
                    setTypedDate(value);
                    setError('');
                  }} />
                <PlannerAction colors={colors} onPress={() => {
                  const date = parseLocalDate(typedDate.trim());
                  if (date) applyDate(date);
                  else setError('Enter a valid date in YYYY-MM-DD format.');
                }}>Use date</PlannerAction>
              </View>
            </>
          ) : usePreset && !template ? (
            <>
              <Text style={[styles.subtitle, { color: colors.text }]}>Checklist presets</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Office morning" onPress={() => chooseTemplate('office')}
                style={[styles.field, { borderColor: colors.border }]}>
                <View style={styles.fieldLabel}>
                  <Text style={{ color: colors.text }}>Office morning</Text>
                  <Text style={[styles.caption, { color: colors.muted }]}>{officeMorningTasks.join(', ')}</Text>
                </View>
                <Text style={{ color: colors.muted }}>›</Text>
              </Pressable>
              <Text style={{ color: colors.muted }}>Each scheduled day starts with a fresh checklist.</Text>
              <PlannerAction colors={colors} onPress={() => chooseTemplate('custom')}>Custom checklist</PlannerAction>
            </>
          ) : confirmDelete ? (
            <>
              <Text style={{ color: colors.text }}>{item?.title}</Text>
              {deletesSeries && <Text style={{ color: colors.text }}>This deletes the repeating task and all its saved check-ins.</Text>}
              <PlannerAction colors={colors} disabled={saving} onPress={back}>Cancel</PlannerAction>
            </>
          ) : kind === 'event' ? (
            <>
              <Text style={[styles.subtitle, { color: colors.text }]}>Appointment</Text>
              {field('title', 'Title', 'Event title', 'Event title', appointmentTitleLimit)}
              {dateField('Date')}
              {reschedule && picked && <PlannerWeek date={picked} colors={colors} onSelect={(day) => changeString('dateKey', localDateKey(day))} />}
              {field('time', 'Starts', 'Time (HH:MM)', 'HH:MM', 5)}
              {field('endTime', 'Ends', 'End time (HH:MM)', 'Optional', 5)}
              {item && !reschedule && <PlannerAction colors={colors} disabled={saving} onPress={() => setReschedule(true)}>Reschedule</PlannerAction>}
            </>
          ) : (
            <>
              {usePreset ? (
                template === 'custom' || editChecklist ? field('title', 'One task per line', 'One task per line', 'One task per line', undefined, true)
                  : <>
                    {values.title.split('\n').map((title, index) => (
                      <View key={index} style={styles.previewRow}>
                        <View style={[styles.previewRing, { borderColor: colors.muted }]} />
                        <Text style={[styles.fieldLabel, { color: colors.text }]}>{title}</Text>
                      </View>
                    ))}
                    <PlannerAction colors={colors} disabled={editingLocked} onPress={() => setEditChecklist(true)}>Edit checklist</PlannerAction>
                  </>
              ) : field('title', 'Task', 'Task title', 'Task title', taskTitleLimit)}
              {dateField('Starts')}
              {repeatFields()}
              {!item && !usePreset && <PlannerAction colors={colors} onPress={() => {
                taskDraft.current = { values, repeat };
                setUsePreset(true);
              }}>Use checklist preset</PlannerAction>}
            </>
          )}
          {error ? <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text> : null}
          {!calendar && (!usePreset || template) && (
            <PlannerAction colors={colors} primary disabled={saving}
              label={kind === 'event' && !item && !saving ? 'Save event' : undefined}
              onPress={() => void (confirmDelete ? deleteItem() : save())}>
              {saving ? (confirmDelete ? 'Deleting…' : 'Saving…') : submitText}
            </PlannerAction>
          )}
          {item && !confirmDelete && !calendar && !reschedule && (
            <PlannerAction label={deleteLabel} colors={colors} disabled={saving} onPress={() => {
              setError('');
              setConfirmDelete(true);
            }}>{kind === 'event' ? 'Remove event' : deleteLabel}</PlannerAction>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, paddingBottom: 32, gap: 10 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { ...typography.title, marginBottom: 12 },
  subtitle: { fontSize: 18, fontWeight: '600', marginTop: 12 },
  field: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', minHeight: 54, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  multiField: { borderBottomWidth: StyleSheet.hairlineWidth, gap: 6 },
  fieldLabel: { fontSize: 15, flexShrink: 1 },
  inputArea: { flex: 1, minWidth: 110 },
  input: { minHeight: 44, paddingVertical: 8, fontSize: 16, textAlign: 'right' },
  multiline: { minHeight: 110, textAlignVertical: 'top', textAlign: 'left' },
  segments: { flexDirection: 'row', flexWrap: 'wrap', padding: 6, gap: 6, borderRadius: 14 },
  segment: { minHeight: 44, minWidth: 110, flex: 1, borderRadius: 12, padding: 8, justifyContent: 'center', alignItems: 'center' },
  segmentLabel: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginVertical: 8 },
  weekday: { minHeight: 44, minWidth: 44, flexGrow: 1, padding: 4, justifyContent: 'center', alignItems: 'center', borderRadius: 12 },
  visibilityOption: { minHeight: 44, padding: 8, justifyContent: 'center', borderRadius: 8 },
  caption: { fontSize: 13, marginTop: 4 },
  previewRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 14 },
  previewRing: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5 },
});
