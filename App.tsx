import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StatusBar as NativeStatusBar, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { type CheckIns, localDateKey, toggleCheckIn } from './src/features/habits/checkIns';
import { palettes } from './src/features/habits/palette';

const habits = [
  { id: 'stretch', label: 'Stretch' },
  { id: 'meditate', label: 'Meditate' },
  { id: 'read', label: 'Read' },
  { id: 'code', label: 'Code' },
];

function shiftDay(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(date.getDate() + days);
  return result;
}

export default function App() {
  const [checkIns, setCheckIns] = useState<CheckIns>(() => new Map());
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const showDayList = width < 350 * fontScale;
  const today = new Date();
  const todayKey = localDateKey(today);
  const monday = shiftDay(today, -((today.getDay() + 6) % 7));
  const sunday = shiftDay(monday, 6);
  const weekDays = Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  function renderCheckIn(date: Date, habit: (typeof habits)[number]) {
    const dateKey = localDateKey(date);
    const checked = checkIns.get(dateKey)?.has(habit.id) ?? false;
    const canCheckIn = dateKey === todayKey;
    const label = showDayList ? habit.label : checked ? '✓' : canCheckIn ? '○' : '·';
    const style = showDayList ? styles.habitItem : styles.checkMark;

    if (!canCheckIn) {
      return (
        <Text key={habit.id} accessible={showDayList} importantForAccessibility={showDayList ? 'auto' : 'no'}
          style={[style, !showDayList && styles.cell, { color: colors.muted }]}>{label}</Text>
      );
    }

    return (
      <Pressable key={habit.id} accessibilityRole="checkbox" accessibilityLabel={habit.label}
        accessibilityState={{ checked }}
        onPress={() => {
          if (dateKey === localDateKey(new Date())) {
            setCheckIns((previous) => toggleCheckIn(previous, dateKey, habit.id));
          }
        }}
        style={({ pressed }) => [
          showDayList ? styles.listCheckIn : styles.gridCheckIn,
          pressed && { opacity: 0.65 },
        ]}>
        <Text style={[style, { color: colors.text }]}>
          {showDayList ? (checked ? '✓  ' : '○  ') + label : label}
        </Text>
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
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Habits</Text>
      <Text style={[styles.week, { color: colors.muted }]}>{shortDate(monday)} – {shortDate(sunday)}</Text>
      <View style={[styles.grid, { borderColor: colors.border, backgroundColor: colors.surface }]}>
        {showDayList ? weekDays.map((date, index) => {
          const isToday = date.getDay() === today.getDay();
          return (
            <View key={index} style={[styles.divider, {
              borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: isToday ? colors.currentDay : colors.surface,
            }]}>
              <Text accessibilityRole="header" style={[styles.dayHeading, { color: colors.text }]}>
                {date.toLocaleDateString(undefined, { weekday: 'long' })}{isToday ? ' · Today' : ''}
              </Text>
              {habits.map((habit) => renderCheckIn(date, habit))}
            </View>
          );
        }) : (
          <>
            <View style={styles.row}>
              <Text style={[styles.day, { color: colors.muted }]}>Day</Text>
              {habits.map((habit) => (
                <Text key={habit.id} style={[styles.cell, { color: colors.text }]}>{habit.label}</Text>
              ))}
            </View>
            {weekDays.map((date, index) => {
              const isToday = date.getDay() === today.getDay();
              return (
                <View key={index} style={[styles.row, styles.divider, {
                  borderColor: colors.border,
                  backgroundColor: isToday ? colors.currentDay : colors.surface,
                }]}>
                  <Text accessibilityLabel={isToday ? 'Today, ' + date.toLocaleDateString(undefined, { weekday: 'long' }) : undefined}
                    style={[styles.day, { color: colors.text, fontWeight: isToday ? '700' : '400' }]}>
                    {date.toLocaleDateString(undefined, { weekday: 'short' })}
                  </Text>
                  {habits.map((habit) => renderCheckIn(date, habit))}
                </View>
              );
            })}
          </>
        )}
      </View>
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
  week: { fontSize: 16, marginTop: 8, marginBottom: 24 },
  grid: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: 'hidden' },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  day: { flex: 1, fontSize: 13 },
  cell: { flex: 1, fontSize: 12, textAlign: 'center' },
  dayHeading: { fontSize: 16, fontWeight: '700', paddingHorizontal: 16, paddingTop: 14 },
  gridCheckIn: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  listCheckIn: { minHeight: 44, justifyContent: 'center' },
  checkMark: { fontSize: 16, textAlign: 'center' },
  habitItem: { fontSize: 16, paddingHorizontal: 16, paddingVertical: 14 },
});
