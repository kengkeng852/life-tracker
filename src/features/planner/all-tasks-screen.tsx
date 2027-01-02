import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { controls, layout, typography } from '../../theme/foundations';
import { parseLocalDate } from '../../dates/local-date';
import { localTasks } from '../../storage/local-tasks';
import { palettes } from '../../theme/palette';
import { PlannerItemEditor } from './planner-item-editor';
import { type PlannerTask, repeatCaption, taskVisibilityLabels } from './task';

export function AllTasksScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const [tasks, setTasks] = useState<PlannerTask[] | 'error' | null>(null);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<PlannerTask | null>(null);

  useEffect(() => {
    let current = true;
    function update(result: PlannerTask[] | 'error') {
      if (current) setTasks(result);
    }
    void localTasks.listAll().then(update, () => update('error'));
    return () => { current = false; };
  }, [revision]);

  function close() {
    if (router.canDismiss()) router.back();
    else router.dismissTo('/planner');
  }

  function refresh() {
    setTasks(null);
    setRevision((value) => value + 1);
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>All tasks</Text>
        <Pressable accessibilityRole="button" onPress={close} style={({ pressed }) => [styles.action, pressed && controls.pressed]}>
          <Text style={[styles.actionLabel, { color: colors.text }]}>Back to Planner</Text>
        </Pressable>
      </View>
      {tasks === null && <Text style={{ color: colors.muted }}>Loading tasks…</Text>}
      {tasks === 'error' && (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.text }}>Couldn’t load tasks.</Text>
          <Pressable accessibilityRole="button" onPress={refresh} style={({ pressed }) => [styles.action, pressed && controls.pressed]}>
            <Text style={[styles.actionLabel, { color: colors.text }]}>Retry loading tasks</Text>
          </Pressable>
        </>
      )}
      {Array.isArray(tasks) && (
        <FlatList
          data={tasks}
          keyExtractor={(task) => task.id}
          ListEmptyComponent={<Text style={{ color: colors.muted }}>No tasks yet</Text>}
          renderItem={({ item }) => {
            const date = parseLocalDate(item.dateKey)?.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
            const status = [date, taskVisibilityLabels[item.visibility], item.weekdayMask ? repeatCaption(item.weekdayMask) : item.completed ? 'Completed' : 'Open'].join(' · ');
            return (
              <View style={[styles.row, { borderColor: colors.border }]}>
                <Pressable accessibilityRole="button" accessibilityLabel={'Edit ' + item.title} accessibilityHint={status}
                  onPress={() => setEditing(item)} style={({ pressed }) => [styles.action, styles.item, pressed && controls.pressed]}>
                  <Text style={[styles.label, { color: colors.text }]}>{item.title}</Text>
                  <Text style={{ color: colors.muted }}>{status}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={'View date for ' + item.title}
                  onPress={() => router.dismissTo({ pathname: '/planner', params: { date: item.dateKey } })} style={({ pressed }) => [styles.action, pressed && controls.pressed]}>
                  <Text style={[styles.actionLabel, { color: colors.text }]}>View</Text>
                </Pressable>
              </View>
            );
          }}
        />
      )}
      {editing && (
        <PlannerItemEditor selection={{ kind: 'task', item: editing }} dateKey={editing.dateKey} colors={colors}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: layout.pageInset, paddingTop: 16 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 },
  title: { ...typography.title, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  action: { ...controls.target, paddingVertical: 6 },
  item: { flex: 1 },
  label: { fontSize: 16, fontWeight: '600' },
  actionLabel: { fontSize: 15, fontWeight: '600' },
});
