import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { localDateKey, parseLocalDate } from '../../dates/local-date';
import { localTasks } from '../../storage/local-tasks';
import type { palettes } from '../../theme/palette';
import { useSyncEdit } from '../backup/restore-context';
import { PlannerAction } from './planner-calendar';
import { PlannerItemEditor } from './planner-item-editor';
import { type PlannerTask, repeatCaption, workweekMask } from './task';

type Props = {
  date: Date;
  colors: typeof palettes.ink;
  scheduleClear: boolean;
  movedDate: Date | null;
  onSelectDate: (dateKey: string) => void;
};

type DayTasks = {
  dateKey: string;
  revision: number;
  result: PlannerTask[] | 'error';
};

export function PlannerTasks({ date, colors, onSelectDate, scheduleClear, movedDate }: Props) {
  const dateKey = localDateKey(date);
  const [day, setDay] = useState<DayTasks | null>(null);
  const [revision, setRevision] = useState(0);
  const [collapsedDay, setCollapsedDay] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ dateKey: string; task: PlannerTask | null; checklist?: boolean } | null>(null);
  const [updating, setUpdating] = useState(false);
  useSyncEdit('planner', updating);
  const [failedDay, setFailedDay] = useState<string | null>(null);
  const writeInProgress = useRef(false);
  const result = day?.dateKey === dateKey && day.revision === revision ? day.result : undefined;
  const tasks = Array.isArray(result) ? result : [];
  const active = tasks.filter(({ completed }) => !completed);
  const completed = tasks.filter((task) => task.completed);
  const expanded = collapsedDay !== dateKey;
  const empty = Array.isArray(result) && tasks.length === 0 && scheduleClear && !movedDate;

  useFocusEffect(useCallback(() => {
    let current = true;
    setDay(null);
    const apply = (result: DayTasks['result']) => {
      if (current) setDay({ dateKey, revision, result });
    };
    void localTasks.list(dateKey).then(apply, () => apply('error'));
    return () => { current = false; };
  }, [dateKey, revision]));

  function refresh() {
    setRevision((value) => value + 1);
  }

  function openEditor(task: PlannerTask | null) {
    if (!writeInProgress.current) setEditor({ dateKey, task });
  }

  async function changeCompletion(task: PlannerTask) {
    if (writeInProgress.current) return;
    writeInProgress.current = true;
    setUpdating(true);
    setFailedDay(null);
    try {
      await localTasks.setCompleted(task.id, dateKey, !task.completed, task.weekdayMask !== 0);
    } catch {
      setFailedDay(dateKey);
    } finally {
      if (!task.completed) setCollapsedDay(null);
      writeInProgress.current = false;
      setUpdating(false);
      refresh();
    }
  }

  function taskRow(task: PlannerTask) {
    const originalDate = task.dateKey < dateKey ? parseLocalDate(task.dateKey) : null;
    const from = originalDate?.toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric',
      year: date.getFullYear() === originalDate.getFullYear() ? undefined : 'numeric',
    });
    const caption = task.weekdayMask === workweekMask ? 'Weekdays' : task.weekdayMask ? repeatCaption(task.weekdayMask)
      : from ? 'From ' + from : 'One-time task';
    return (
      <View key={task.id} style={styles.row}>
        {task.completed ? (
          <View style={styles.mark}><Text style={[styles.checked, { color: colors.background, backgroundColor: colors.text }]}>✓</Text></View>
        ) : (
          <Pressable accessibilityRole="checkbox" accessibilityLabel={'Complete ' + task.title}
            accessibilityState={{ checked: false, disabled: updating }}
            disabled={updating} onPress={() => void changeCompletion(task)} style={styles.mark}>
            <View style={[styles.ring, { borderColor: colors.muted }]} />
          </Pressable>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel={'Edit ' + task.title} accessibilityHint={caption}
          disabled={updating} onPress={() => openEditor(task)} style={[styles.action, styles.task]}>
          <Text style={[styles.label, { color: colors.text }]}>{task.title}</Text>
          <Text style={[styles.caption, { color: colors.muted }]}>{caption}</Text>
        </Pressable>
        {task.completed && <PlannerAction label={'Undo ' + task.title} colors={colors} disabled={updating}
          onPress={() => void changeCompletion(task)}>Undo</PlannerAction>}
      </View>
    );
  }

  return (
    <View style={styles.section}>
      {empty ? (
        <View style={styles.empty}>
          <Text accessibilityRole="header" style={[styles.emptyTitle, { color: colors.text }]}>No tasks planned</Text>
          <Text style={[styles.emptyText, { color: colors.muted }]}>Your day is clear.</Text>
          <PlannerAction colors={colors} primary onPress={() => openEditor(null)}>Add task</PlannerAction>
        </View>
      ) : (
        <View style={styles.bar}>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>To do</Text>
          <PlannerAction colors={colors} disabled={updating} onPress={() => openEditor(null)}>Add task</PlannerAction>
        </View>
      )}
      {result === undefined && <Text style={{ color: colors.muted }}>Loading tasks…</Text>}
      {result === 'error' && (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.text }}>Couldn’t load tasks.</Text>
          <Pressable accessibilityRole="button" onPress={refresh} style={styles.action}>
            <Text style={[styles.actionLabel, { color: colors.text }]}>Retry loading tasks</Text>
          </Pressable>
        </>
      )}
      {failedDay === dateKey && (
        <Text accessibilityRole="alert" style={{ color: colors.text }}>Couldn’t update the task. Try again.</Text>
      )}
      {Array.isArray(result) && !empty && active.length === 0 && (
        <Text style={{ color: colors.muted }}>{completed.length ? 'All tasks complete' : 'No tasks planned'}</Text>
      )}
      {movedDate && <PlannerAction colors={colors} onPress={() => onSelectDate(localDateKey(movedDate))}>
        {"View " + movedDate.toLocaleDateString(undefined, { weekday: 'long' }) + "’s schedule"}
      </PlannerAction>}
      {active.map(taskRow)}
      <PlannerAction label="Checklist preset" colors={colors} disabled={updating}
        onPress={() => setEditor({ dateKey, task: null, checklist: true })}>Checklist presets</PlannerAction>
      {completed.length > 0 && (
        <View style={[styles.completedSection, { borderColor: colors.border }]}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
            accessibilityLabel={'Completed · ' + completed.length}
            onPress={() => setCollapsedDay(expanded ? dateKey : null)} style={styles.action}>
            <Text style={[styles.heading, { color: colors.text }]}>Completed</Text>
          </Pressable>
          {expanded && completed.map(taskRow)}
        </View>
      )}
      {editor && (
        <PlannerItemEditor selection={editor.checklist ? { kind: 'preset', item: null } : { kind: 'task', item: editor.task }} dateKey={editor.dateKey} colors={colors}
          onClose={() => {
            setEditor(null);
            refresh();
          }}
          onSaved={(savedDate) => {
            if (!editor.task && savedDate !== editor.dateKey) onSelectDate(savedDate);
            setEditor(null);
            refresh();
          }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 4 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  heading: { fontSize: 18, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 61, columnGap: 4 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingVertical: 6 },
  actionLabel: { fontSize: 16, fontWeight: '600' },
  mark: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5 },
  checked: { minWidth: 22, borderRadius: 99, paddingHorizontal: 4, paddingVertical: 2, textAlign: 'center', fontSize: 12 },
  task: { flex: 1 },
  label: { fontSize: 16 },
  caption: { fontSize: 13, marginTop: 2 },
  completedSection: { borderTopWidth: StyleSheet.hairlineWidth },
  empty: { paddingTop: 98, gap: 12, marginBottom: 8 },
  emptyTitle: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  emptyText: { fontSize: 16, textAlign: 'center', marginBottom: 19 },
});
