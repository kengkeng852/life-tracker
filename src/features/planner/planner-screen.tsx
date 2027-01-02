import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { layout, typography } from '../../theme/foundations';
import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localAppointments } from '../../storage/local-appointments';
import { palettes } from '../../theme/palette';
import { type Appointment, appointmentDuration } from './appointment';
import { PlannerAction, PlannerWeek, plannerDateCaption, plannerDateLabel } from './planner-calendar';
import { PlannerItemEditor } from './planner-item-editor';
import { PlannerTasks } from './planner-tasks';

type Schedule = {
  dateKey: string;
  revision: number;
  result: Appointment[] | 'error';
};

export default function PlannerScreen() {
  const today = useToday();
  const { width, fontScale } = useWindowDimensions();
  const { date: selectedDay } = useLocalSearchParams<{ date?: string }>();
  const selectedDate = typeof selectedDay === 'string' ? parseLocalDate(selectedDay) : null;
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [editor, setEditor] = useState<{ dateKey: string; appointment: Appointment | null } | null>(null);
  const [revision, setRevision] = useState(0);
  const [moved, setMoved] = useState<{ id: string; from: string; to: string } | null>(null);
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const date = selectedDate ?? today;
  const dateKey = localDateKey(date);
  const isToday = dateKey === localDateKey(today);
  const result = schedule?.dateKey === dateKey && schedule.revision === revision ? schedule.result : undefined;
  const appointments = Array.isArray(result) ? result : [];
  const movedDate = moved?.from === dateKey ? parseLocalDate(moved.to) : null;
  const useDateList = width < 348 || fontScale > 1.3;

  useEffect(() => {
    let current = true;
    const setResult = (result: Schedule['result']) => {
      if (current) setSchedule({ dateKey, revision, result });
    };
    void localAppointments.list(dateKey).then(setResult, () => setResult('error'));
    return () => { current = false; };
  }, [dateKey, revision]);

  function selectDate(key?: string) {
    router.setParams({ date: key });
  }

  function navigateWeek(days: number) {
    const key = localDateKey(shiftLocalDay(date, days));
    if (parseLocalDate(key)) selectDate(key);
  }

  function refreshSchedule() {
    setRevision((value) => value + 1);
  }

  const week = <PlannerWeek date={date} colors={colors} onSelect={(day) => selectDate(localDateKey(day))} />;
  return (
    <>
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
        <View style={styles.bar}>
          <Text accessibilityLabel={isToday ? 'Today, ' + plannerDateLabel(date) : plannerDateLabel(date)}
            style={[styles.caption, { color: colors.text }]}>
            {plannerDateCaption(date)}
          </Text>
          <PlannerAction colors={colors} label="Open calendar"
            onPress={() => router.push({ pathname: '/planner/calendar', params: { date: selectedDate ? dateKey : undefined } })}>Week</PlannerAction>
        </View>
        <View style={styles.bar}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {isToday ? 'Today' : date.toLocaleDateString(undefined, { weekday: 'long' })}
          </Text>
          <PlannerAction colors={colors} onPress={() => setEditor({ dateKey, appointment: null })}>Add event</PlannerAction>
        </View>
        {!useDateList && week}
        {appointments.length > 0 && (
          <View style={[styles.schedule, { borderColor: colors.border }]}>
            <Text accessibilityRole="header" style={[styles.section, { color: colors.text }]}>Schedule</Text>
            {appointments.map((appointment) => {
              const duration = appointmentDuration(appointment);
              return (
                <Pressable key={appointment.id} accessibilityRole="button"
                  accessibilityLabel={appointment.time + ' ' + appointment.title}
                  accessibilityHint={duration === null ? undefined : duration + ' minutes'}
                  onPress={() => setEditor({ dateKey, appointment })} style={styles.row}>
                  <Text style={[styles.time, { color: colors.text }]}>{appointment.time}</Text>
                  <View style={styles.event}>
                    <Text style={[styles.eventTitle, { color: colors.text }]}>{appointment.title}</Text>
                    {duration !== null && <Text style={[styles.detail, { color: colors.muted }]}>{duration} min</Text>}
                  </View>
                  <Text style={{ color: colors.muted }}>›</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {result === undefined && <Text style={{ color: colors.muted }}>Loading events…</Text>}
        {result === 'error' && (
          <>
            <Text accessibilityRole="alert" style={{ color: colors.text }}>Couldn’t load events.</Text>
            <PlannerAction colors={colors} label="Retry loading events" onPress={refreshSchedule}>Retry</PlannerAction>
          </>
        )}
        <PlannerTasks date={date} colors={colors} onSelectDate={selectDate} scheduleClear={Array.isArray(result) && result.length === 0}
          movedDate={movedDate} />
        {useDateList && week}
        <View style={styles.bar}>
          <PlannerAction colors={colors} label="Previous week" onPress={() => navigateWeek(-7)}>{'‹'}</PlannerAction>
          {!isToday && <PlannerAction colors={colors} label="Go to today" onPress={() => selectDate()}>Today</PlannerAction>}
          <PlannerAction colors={colors} onPress={() => router.push('/planner/all-tasks')}>All tasks</PlannerAction>
          <PlannerAction colors={colors} label="Next week" onPress={() => navigateWeek(7)}>{'›'}</PlannerAction>
        </View>
      </ScrollView>
      {editor && (
        <PlannerItemEditor selection={{ kind: 'event', item: editor.appointment }} dateKey={editor.dateKey} colors={colors}
          onClose={() => setEditor(null)}
          onSaved={(savedDate, rescheduled, removed) => {
            if (removed && editor.appointment?.id === moved?.id) setMoved(null);
            else if (savedDate !== editor.dateKey) {
              if (editor.appointment) setMoved({ id: editor.appointment.id, from: editor.dateKey, to: savedDate });
              if (!editor.appointment || rescheduled) selectDate(savedDate);
            }
            setEditor(null);
            refreshSchedule();
          }} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: layout.pageInset, paddingTop: 12, paddingBottom: 24 },
  title: { ...typography.title, flexShrink: 1 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  caption: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  schedule: { paddingTop: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  section: { fontSize: 18, fontWeight: '700', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 62, paddingVertical: 10, columnGap: 12 },
  time: { fontSize: 16, fontWeight: '600', minWidth: 68 },
  event: { flex: 1, gap: 2 },
  eventTitle: { fontSize: 16, fontWeight: '500' },
  detail: { fontSize: 13 },
});
