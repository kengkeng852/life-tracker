import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { actionFeedback, controls, typography } from '../../theme/foundations';
import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import type { palettes } from '../../theme/palette';

type Colors = typeof palettes.ink;
type DatePickerProps = { date: Date; colors: Colors; onSelect: (date: Date) => void };
const fullDate: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };

export const plannerDateLabel = (date: Date) => date.toLocaleDateString(undefined, fullDate);
export const plannerDateCaption = (date: Date) =>
  date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

function startOfWeek(date: Date) {
  return shiftLocalDay(date, -((date.getDay() + 6) % 7));
}

function monthStart(date: Date, offset = 0) {
  const month = new Date(date);
  month.setDate(1);
  month.setMonth(month.getMonth() + offset);
  return month;
}

export function PlannerAction({ label, value, children, colors, onPress, primary, disabled }: {
  label?: string; value?: string; children: string; colors: Colors; onPress: () => void; primary?: boolean; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityValue={value ? { text: value } : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [
        styles.action, primary && styles.primary, primary && { backgroundColor: colors.text },
        actionFeedback(pressed, disabled),
      ]}>
      <Text style={[styles.actionText, primary && typography.primary, { color: primary ? colors.background : colors.text }]}>{children}</Text>
    </Pressable>
  );
}

export function PlannerWeek({ date, colors, onSelect }: DatePickerProps) {
  return <CalendarWeek first={startOfWeek(date)} date={date} colors={colors} onSelect={onSelect} />;
}

function CalendarWeek({ first, date, colors, onSelect, month }: DatePickerProps & { first: Date; month?: Date }) {
  const { width, fontScale } = useWindowDimensions();
  const useDateList = width < 348 || fontScale > 1.3;
  return (
    <View style={[styles.week, !useDateList && styles.weekStrip, { borderColor: colors.border }]}>
      {Array.from({ length: 7 }, (_, index) => {
        const day = shiftLocalDay(first, index);
        const key = localDateKey(day);
        const selected = key === localDateKey(date);
        const dayColor = month && day.getMonth() !== month.getMonth() ? colors.muted : colors.text;
        return (
          <Pressable key={key} accessibilityRole="button" accessibilityLabel={plannerDateLabel(day)}
            accessibilityState={{ selected }} disabled={!parseLocalDate(key)} onPress={() => onSelect(day)}
            style={[styles.day, useDateList && selected && { backgroundColor: colors.currentDay }]}>
            {useDateList ? (
              <Text style={{ color: dayColor }}>{plannerDateLabel(day)}</Text>
            ) : (
              <>
                <Text style={[styles.weekday, { color: colors.muted }]}>
                  {day.toLocaleDateString(undefined, { weekday: 'short' })}
                </Text>
                <View style={[styles.dayNumber, selected && { backgroundColor: colors.text }]}>
                  <Text style={[styles.number, { color: selected ? colors.background : dayColor }]}>{day.getDate()}</Text>
                </View>
              </>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

export function PlannerMonth({ date, colors, onSelect, showWeek = true }: DatePickerProps & { showWeek?: boolean }) {
  const [month, setMonth] = useState(() => monthStart(date));
  const first = startOfWeek(month);
  const nextMonth = monthStart(month, 1);
  const previousMonth = monthStart(month, -1);
  const weekStart = startOfWeek(date);
  const weekEnd = shiftLocalDay(weekStart, 6);
  const monthLabel = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const weeks: Date[] = [];
  for (let week = first; week < nextMonth; week = shiftLocalDay(week, 7)) weeks.push(week);
  return (
    <View>
      <View style={styles.bar}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{monthLabel}</Text>
        <View style={styles.bar}>
          <PlannerAction label="Previous month" colors={colors} disabled={!parseLocalDate(localDateKey(previousMonth))}
            onPress={() => setMonth(previousMonth)}>{'‹'}</PlannerAction>
          <PlannerAction label="Next month" colors={colors} disabled={!parseLocalDate(localDateKey(nextMonth))}
            onPress={() => setMonth(nextMonth)}>{'›'}</PlannerAction>
        </View>
      </View>
      {weeks.map((week) => <CalendarWeek key={localDateKey(week)} date={date} first={week} month={month}
        colors={colors} onSelect={onSelect} />)}
      {showWeek && <Text style={[styles.hint, { color: colors.muted }]}>
        {weekStart.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
        {' – '}
        {weekEnd.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
        {' · Selected week'}
      </Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  heading: { flexShrink: 1, ...typography.title },
  action: { ...controls.target, paddingHorizontal: 8, paddingVertical: 7, alignItems: 'center' },
  primary: { ...controls.primary, paddingHorizontal: 16 },
  actionText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  week: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 5 },
  weekStrip: { flexDirection: 'row' },
  day: { flex: 1, minHeight: 48, minWidth: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  weekday: { fontSize: 11, paddingVertical: 2, textAlign: 'center' },
  dayNumber: { minWidth: 33, minHeight: 33, borderRadius: 99, alignItems: 'center', justifyContent: 'center' },
  number: { fontSize: 16, fontWeight: '600' },
  hint: { marginVertical: 14, fontSize: 14 },
});
