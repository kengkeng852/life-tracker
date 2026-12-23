import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StatusBar as NativeStatusBar, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { type CheckIns, localDateKey, toggleCheckIn, weekFor } from './src/features/habits/checkIns';
import { palettes } from './src/features/habits/palette';

const habits = [
  { id: 'stretch', label: 'Stretch' },
  { id: 'meditate', label: 'Meditate' },
  { id: 'read', label: 'Read' },
  { id: 'code', label: 'Code' },
];

type Habit = (typeof habits)[number];
type Day = ReturnType<typeof weekFor>[number];

export default function App() {
  const [checkIns, setCheckIns] = useState<CheckIns>(() => new Map());
  const [offset, setOffset] = useState(0);
  const [history, setHistory] = useState<Habit | null>(null);
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const showDayList = history !== null || width < Math.max(300, 350 * fontScale);
  const today = new Date();
  const weekDays = weekFor(today, offset);
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  function historyButton(habit: Habit) {
    return (
      <Pressable key={habit.id} accessibilityRole="button" accessibilityLabel={habit.label + ' history'}
        onPress={() => setHistory(habit)}
        style={({ pressed }) => [showDayList ? styles.action : styles.gridCheckIn, pressed && styles.pressed]}>
        <Text style={[showDayList ? styles.link : styles.column, { color: colors.text }]}>{habit.label}</Text>
      </Pressable>
    );
  }

  function renderCheckIn({ date, key: dateKey, future, isToday }: Day, habit: Habit) {
    const checked = checkIns.get(dateKey)?.has(habit.id) ?? false;
    const status = future ? 'Later' : checked ? 'Done' : isToday ? 'Open' : 'Missed';
    const mark = future ? '·' : checked ? '✓' : isToday ? '○' : '×';
    const label = showDayList ? mark + '  ' + (history ? status : habit.label) : mark;
    const style = showDayList ? styles.habitItem : styles.checkMark;

    return (
      <Pressable key={habit.id} accessibilityRole="checkbox" disabled={future}
        accessibilityLabel={[habit.label, shortDate(date), status].join(', ')}
        accessibilityState={{ checked, disabled: future }}
        onPress={() => {
          if (dateKey <= localDateKey(new Date())) {
            setCheckIns((previous) => toggleCheckIn(previous, dateKey, habit.id));
          }
        }}
        style={({ pressed }) => [
          showDayList ? styles.listCheckIn : styles.gridCheckIn,
          pressed && styles.pressed,
        ]}>
        <Text style={[style, { color: future ? colors.muted : colors.text }]}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Text style={[styles.date, { color: colors.muted }]}>
        {today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
      </Text>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
        {history ? history.label + ' history' : 'Habits'}
      </Text>
      {history && (
        <Pressable accessibilityRole="button" style={styles.action} onPress={() => setHistory(null)}>
          <Text style={[styles.link, { color: colors.text }]}>All habits</Text>
        </Pressable>
      )}
      <Text style={[styles.week, { color: colors.muted }]}>{shortDate(weekDays[0].date)} – {shortDate(weekDays[6].date)}</Text>
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous week" style={styles.action}
          onPress={() => setOffset((value) => value - 1)}>
          <Text style={[styles.link, { color: colors.text }]}>‹ Previous</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.action} onPress={() => setOffset(0)}>
          <Text style={[styles.link, { color: colors.text }]}>This week</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Next week" style={styles.action}
          onPress={() => setOffset((value) => value + 1)}>
          <Text style={[styles.link, { color: colors.text }]}>Next ›</Text>
        </Pressable>
      </View>
      {showDayList && !history && (
        <>
          <Text accessibilityRole="header" style={{ color: colors.muted }}>Habit history</Text>
          <View style={styles.controls}>{habits.map(historyButton)}</View>
        </>
      )}
      <View style={[styles.grid, { borderColor: colors.border, backgroundColor: colors.surface }]}>
        {showDayList ? weekDays.map((day, index) => {
          const { date, isToday } = day;
          return (
            <View key={day.key} style={[styles.divider, {
              borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: isToday ? colors.currentDay : colors.surface,
            }]}>
              <Text accessibilityRole="header" style={[styles.dayHeading, { color: colors.text }]}>
                {date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}{isToday ? ' · Today' : ''}
              </Text>
              {(history ? [history] : habits).map((habit) => renderCheckIn(day, habit))}
            </View>
          );
        }) : (
          <>
            <View style={styles.row}>
              <Text style={[styles.day, { color: colors.muted }]}>Day</Text>
              {habits.map(historyButton)}
            </View>
            {weekDays.map((day) => {
              const { date, isToday } = day;
              return (
                <View key={day.key} style={[styles.row, styles.divider, {
                  borderColor: colors.border,
                  backgroundColor: isToday ? colors.currentDay : colors.surface,
                }]}>
                  <Text accessibilityLabel={isToday ? 'Today, ' + date.toLocaleDateString(undefined, { weekday: 'long' }) : undefined}
                    style={[styles.day, { color: colors.text, fontWeight: isToday ? '700' : '400' }]}>
                    {date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
                  </Text>
                  {habits.map((habit) => renderCheckIn(day, habit))}
                </View>
              );
            })}
          </>
        )}
      </View>
      {!history && <Text style={[styles.week, { color: colors.muted }]}>✓ Done   ○ Open   × Missed   · Later</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingBottom: 28,
    paddingTop: Platform.OS === 'android' ? (NativeStatusBar.currentHeight ?? 0) + 16 : 16,
  },
  date: { fontSize: 14 },
  title: { fontSize: 34, fontWeight: '700', marginTop: 8 },
  week: { fontSize: 16, marginTop: 8 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8, marginBottom: 8 },
  action: { minHeight: 44, minWidth: 44, maxWidth: '100%', justifyContent: 'center' },
  link: { fontSize: 15, textDecorationLine: 'underline' },
  pressed: { opacity: 0.65 },
  grid: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: 'hidden' },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  day: { flex: 1, fontSize: 13 },
  column: { fontSize: 12, textAlign: 'center', textDecorationLine: 'underline' },
  dayHeading: { fontSize: 16, fontWeight: '700', paddingHorizontal: 16, paddingTop: 14 },
  gridCheckIn: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  listCheckIn: { minHeight: 44, justifyContent: 'center' },
  checkMark: { fontSize: 16, textAlign: 'center' },
  habitItem: { fontSize: 16, paddingHorizontal: 16, paddingVertical: 14 },
});
