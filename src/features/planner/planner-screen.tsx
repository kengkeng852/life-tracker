import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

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

const dateName: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };

export default function PlannerScreen() {
  const today = useToday();
  const { width, fontScale } = useWindowDimensions();
  const { date: selectedDay } = useLocalSearchParams<{ date?: string }>();
  const selectedDate = typeof selectedDay === 'string' ? parseLocalDate(selectedDay) : null;
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [editor, setEditor] = useState<{ dateKey: string; appointment: Appointment | null } | null>(null);
  const [revision, setRevision] = useState(0);
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const date = selectedDate ?? today;
  const dateKey = localDateKey(date);
  const isToday = dateKey === localDateKey(today);
  const dateLabel = date.toLocaleDateString(undefined, dateName);
  const shortDate = date.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
  const monday = shiftLocalDay(date, -((date.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, index) => shiftLocalDay(monday, index));
  const useDateList = width < 348 || fontScale > 1.3;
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
        <View style={styles.bar}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Planner</Text>
          {action('All tasks', 'All tasks', () => router.push('/planner/all-tasks'))}
        </View>
        <View style={styles.bar}>
          <Text accessibilityLabel={isToday ? 'Today, ' + dateLabel : dateLabel} style={[styles.day, { color: colors.text }]}>
            {isToday ? 'Today · ' + shortDate : shortDate}
          </Text>
          <View style={styles.dayActions}>
            {action('Previous week', '‹', () => router.setParams({ date: localDateKey(shiftLocalDay(date, -7)) }))}
            {!isToday && action('Go to today', 'Today', () => router.setParams({ date: undefined }))}
            {action('Next week', '›', () => router.setParams({ date: localDateKey(shiftLocalDay(date, 7)) }))}
          </View>
        </View>
        <View style={[styles.week, !useDateList && styles.weekStrip]}>
          {week.map((day) => {
            const key = localDateKey(day);
            const label = day.toLocaleDateString(undefined, dateName);
            const selected = key === dateKey;
            return (
              <Pressable key={key} accessibilityRole="button" accessibilityLabel={label}
                accessibilityState={{ selected }} onPress={() => router.setParams({ date: key })}
                style={[styles.weekDay, !useDateList && styles.weekCell,
                  { backgroundColor: selected ? colors.text : colors.background }]}>
                {useDateList ? (
                  <Text style={{ color: selected ? colors.background : colors.text }}>{label}</Text>
                ) : (
                  <>
                    <Text style={[styles.weekdayLabel, { color: selected ? colors.background : colors.muted }]}>
                      {day.toLocaleDateString(undefined, { weekday: 'short' })}
                    </Text>
                    <Text style={[styles.day, { color: selected ? colors.background : colors.text }]}>
                      {day.toLocaleDateString(undefined, { day: 'numeric' })}
                    </Text>
                  </>
                )}
              </Pressable>
            );
          })}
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
  title: { fontSize: 34, fontWeight: '700', marginTop: 8 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  day: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  dayActions: { flexDirection: 'row', flexWrap: 'wrap' },
  week: { marginTop: 6, marginBottom: 18 },
  weekStrip: { flexDirection: 'row' },
  weekDay: { minHeight: 44, borderRadius: 13, justifyContent: 'center', padding: 8 },
  weekCell: { flex: 1, minWidth: 44, minHeight: 63, alignItems: 'center', gap: 4, paddingHorizontal: 0 },
  weekdayLabel: { fontSize: 11 },
  action: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  actionLabel: { fontSize: 16, fontWeight: '600' },
  section: { fontSize: 20, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: 10, columnGap: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  eventTitle: { flex: 1, fontSize: 16 },
});
