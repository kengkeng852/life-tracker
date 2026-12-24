import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localAppointments } from '../../storage/local-appointments';
import { palettes } from '../../theme/palette';
import type { Appointment } from './appointment';
import { PlannerItemEditor } from './planner-item-editor';
import { PlannerTasks } from './planner-tasks';

type Schedule = {
  dateKey: string;
  revision: number;
  result: Appointment[] | 'error';
};

export default function PlannerScreen() {
  const today = useToday();
  const { date: selectedDay } = useLocalSearchParams<{ date?: string }>();
  const selectedDate = typeof selectedDay === 'string' ? parseLocalDate(selectedDay) : null;
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [editor, setEditor] = useState<{ dateKey: string; appointment: Appointment | null } | null>(null);
  const [revision, setRevision] = useState(0);
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const date = selectedDate ?? today;
  const dateKey = localDateKey(date);
  const isToday = dateKey === localDateKey(today);
  const dateLabel = date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const result = schedule?.dateKey === dateKey && schedule.revision === revision ? schedule.result : undefined;
  const appointments = Array.isArray(result) ? result : [];

  useEffect(() => {
    let current = true;
    const setResult = (result: Schedule['result']) => {
      if (current) setSchedule({ dateKey, revision, result });
    };
    void localAppointments.list(dateKey).then(setResult, () => setResult('error'));
    return () => { current = false; };
  }, [dateKey, revision]);

  function addEvent() {
    setEditor({ dateKey, appointment: null });
  }

  function refreshSchedule() {
    setRevision((value) => value + 1);
  }

  function action(label: string, visibleText: string, press: () => void) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press} style={styles.action}>
        <Text style={[styles.actionLabel, { color: colors.text }]}>{visibleText}</Text>
      </Pressable>
    );
  }

  return (
    <>
      <ScrollView style={[styles.screen, { backgroundColor: colors.background }]} contentContainerStyle={styles.content}>
        <Text accessibilityLabel={dateLabel} style={[styles.date, { color: colors.muted }]}>
          {date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        </Text>
        <View style={styles.bar}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Planner</Text>
          {action('All tasks', 'All tasks', () => router.push('/planner/all-tasks'))}
        </View>
        <View style={[styles.bar, { borderColor: colors.border }]}>
          <Text style={[styles.day, { color: colors.text }]}>{isToday ? 'Today' : dateLabel}</Text>
          <View style={styles.dayActions}>
            {action('Previous day', '‹', () => router.setParams({ date: localDateKey(shiftLocalDay(date, -1)) }))}
            {!isToday && action('Go to today', 'Today', () => router.setParams({ date: undefined }))}
            {action('Next day', '›', () => router.setParams({ date: localDateKey(shiftLocalDay(date, 1)) }))}
          </View>
        </View>
        {appointments.length > 0 && (
          <View style={styles.bar}>
            <Text accessibilityRole="header" style={[styles.section, { color: colors.text }]}>Schedule</Text>
            {action('Add event', '+ Event', addEvent)}
          </View>
        )}
        {appointments.map((appointment) => (
          <Pressable key={appointment.id} accessibilityRole="button"
            accessibilityLabel={appointment.time + ' ' + appointment.title}
            onPress={() => setEditor({ dateKey, appointment })}
            style={[styles.row, { borderColor: colors.border }]}>
            <Text style={{ color: colors.muted }}>{appointment.time}</Text>
            <Text style={[styles.eventTitle, { color: colors.text }]}>{appointment.title}</Text>
            <Text style={{ color: colors.muted }}>›</Text>
          </Pressable>
        ))}
        {result === undefined && <Text style={{ color: colors.muted }}>Loading events…</Text>}
        {result === 'error' && (
          <>
            <Text accessibilityRole="alert" style={{ color: colors.text }}>Couldn’t load events.</Text>
            {action('Retry loading events', 'Retry', refreshSchedule)}
          </>
        )}
        <PlannerTasks date={date} colors={colors} onSelectDate={(key) => router.setParams({ date: key })}
          onAddEvent={appointments.length === 0 ? addEvent : undefined} />
      </ScrollView>
      {editor && (
        <PlannerItemEditor selection={{ kind: 'event', item: editor.appointment }} dateKey={editor.dateKey} colors={colors}
          onClose={() => setEditor(null)}
          onSaved={(savedDate) => {
            if (!editor.appointment && savedDate !== editor.dateKey) router.setParams({ date: savedDate });
            setEditor(null);
            refreshSchedule();
          }} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 28 },
  date: { fontSize: 13, textAlign: 'center' },
  title: { fontSize: 34, fontWeight: '700', marginTop: 8 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  day: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  dayActions: { flexDirection: 'row', flexWrap: 'wrap' },
  action: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  actionLabel: { fontSize: 16, fontWeight: '600' },
  section: { fontSize: 20, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: 10, columnGap: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  eventTitle: { flex: 1, fontSize: 16 },
});
