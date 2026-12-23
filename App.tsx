import { StatusBar } from 'expo-status-bar';
import { Platform, ScrollView, StatusBar as NativeStatusBar, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { palettes } from './src/features/habits/palette';

const habits = ['Stretch', 'Meditate', 'Read', 'Code'];

function shiftDay(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(date.getDate() + days);
  return result;
}

export default function App() {
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const showDayList = width < 350 * fontScale;
  const today = new Date();
  const monday = shiftDay(today, -((today.getDay() + 6) % 7));
  const sunday = shiftDay(monday, 6);
  const weekDays = Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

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
              {habits.map((habit) => (
                <Text key={habit} style={[styles.habitItem, { color: colors.text }]}>{habit}</Text>
              ))}
            </View>
          );
        }) : (
          <>
            <View style={styles.row}>
              <Text style={[styles.day, { color: colors.muted }]}>Day</Text>
              {habits.map((habit) => (
                <Text key={habit} style={[styles.cell, { color: colors.text }]}>{habit}</Text>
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
                  {habits.map((habit) => (
                    <Text key={habit} accessible={false} importantForAccessibility="no"
                      style={[styles.cell, { color: colors.muted }]}>·</Text>
                  ))}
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
  habitItem: { fontSize: 16, paddingHorizontal: 16, paddingVertical: 14 },
});
