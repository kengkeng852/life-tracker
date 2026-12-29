import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { localTasks } from '../../storage/local-tasks';
import type { palettes } from '../../theme/palette';
import { useSyncEdit } from '../backup/restore-context';
import { PlannerItemEditor } from './planner-item-editor';
import { type PlannerTask, repeatCaption } from './task';

type Props = {
  date: Date;
  colors: typeof palettes.ink;
  onAddEvent?: () => void;
  onSelectDate: (dateKey: string) => void;
};

type DayTasks = {
  dateKey: string;
  revision: number;
  result: PlannerTask[] | 'error';
};

export function PlannerTasks({ date, colors, onSelectDate, onAddEvent }: Props) {
  const dateKey = localDateKey(date);
  const yesterday = localDateKey(shiftLocalDay(date, -1));
  const [day, setDay] = useState<DayTasks | null>(null);
  const [revision, setRevision] = useState(0);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ dateKey: string; task: PlannerTask | null; checklist?: boolean } | null>(null);
  const [updating, setUpdating] = useState(false);
  useSyncEdit('planner', updating);
  const [failedDay, setFailedDay] = useState<string | null>(null);
  const writeInProgress = useRef(false);
  const result = day?.dateKey === dateKey && day.revision === revision ? day.result : undefined;
  const tasks = Array.isArray(result) ? result : [];
  const active = tasks.filter(({ completed }) => !completed);
  const completed = tasks.filter((task) => task.completed);
  const expanded = expandedDay === dateKey;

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
      writeInProgress.current = false;
      setUpdating(false);
      refresh();
    }
  }

  function taskRow(task: PlannerTask) {
    const originalDate = task.dateKey < dateKey ? parseLocalDate(task.dateKey) : null;
    const caption = task.weekdayMask ? repeatCaption(task.weekdayMask) : task.dateKey === yesterday ? 'Yesterday' : originalDate?.toLocaleDateString(undefined, {
      month: 'short', day: 'numeric', year: 'numeric',
    });
    return (
      <View key={task.id} style={[styles.row, { borderColor: colors.border }]}>
        <Pressable accessibilityRole="checkbox"
          accessibilityLabel={(task.completed ? 'Restore ' : 'Complete ') + task.title}
          accessibilityState={{ checked: task.completed, disabled: updating }}
          disabled={updating} onPress={() => void changeCompletion(task)} style={[styles.action, styles.mark]}>
          <Text style={[styles.markLabel, { color: colors.text }]}>{task.completed ? '✓' : '○'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={'Edit ' + task.title} accessibilityHint={caption}
          disabled={updating} onPress={() => openEditor(task)} style={[styles.action, styles.task]}>
          <Text style={[styles.label, { color: task.completed ? colors.muted : colors.text },
            task.completed && styles.completed]}>{task.title}</Text>
          {caption && <Text style={{ color: colors.muted }}>{caption}</Text>}
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.section}>
      <View style={styles.bar}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>To do</Text>
        <View style={styles.addActions}>
          {onAddEvent && (
            <Pressable accessibilityRole="button" accessibilityLabel="Add event" onPress={onAddEvent} style={styles.action}>
              <Text style={[styles.actionLabel, { color: colors.text }]}>+ Event</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" accessibilityLabel="Add task" disabled={updating}
            onPress={() => openEditor(null)} style={styles.action}>
            <Text style={[styles.actionLabel, { color: colors.text }]}>+ Task</Text>
          </Pressable>
        </View>
      </View>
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
      {Array.isArray(result) && active.length === 0 && (
        <Text style={{ color: colors.muted }}>{completed.length ? 'All tasks complete' : 'No tasks scheduled'}</Text>
      )}
      {active.map(taskRow)}
      {completed.length > 0 && (
        <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
            accessibilityLabel={'Completed · ' + completed.length}
            onPress={() => setExpandedDay(expanded ? null : dateKey)} style={styles.completedButton}>
            <Text style={[styles.actionLabel, { color: colors.text }]}>
              {expanded ? '⌄' : '›'} Completed · {completed.length}
            </Text>
          </Pressable>
          {expanded && completed.map(taskRow)}
        </>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel="Checklist preset" disabled={updating}
        onPress={() => setEditor({ dateKey, task: null, checklist: true })} style={styles.action}>
        <Text style={[styles.actionLabel, { color: colors.text }]}>+ Checklist preset</Text>
      </Pressable>
      {editor && (
        <PlannerItemEditor selection={editor.checklist ? { kind: 'preset', item: null } : { kind: 'task', item: editor.task }} dateKey={editor.dateKey} colors={colors}
          onClose={() => {
            setEditor(null);
            if (editor.checklist) refresh();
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
  section: { marginTop: 12 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  addActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, justifyContent: 'flex-end' },
  heading: { fontSize: 20, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, columnGap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingVertical: 6 },
  actionLabel: { fontSize: 16, fontWeight: '600' },
  mark: { alignItems: 'center' },
  markLabel: { fontSize: 23 },
  task: { flex: 1 },
  label: { fontSize: 16 },
  completedButton: { minHeight: 44, justifyContent: 'center', marginTop: 8 },
  completed: { textDecorationLine: 'line-through' },
});
