import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import type { palettes } from '../../theme/palette';
import { type CheckIns, type Habit, localDateKey } from './checkIns';
import { monthStart, summarizeHabitMonth } from './habitMonth';
import type { QuantityEntries } from './quantity';

type Month = ReturnType<typeof summarizeHabitMonth>;
type Day = Month['days'][number];
type Colors = typeof palettes.ink;
const weekdays = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const contentPadding = 20;
const targetSize = 44;

function fullDate(date: Date) {
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

function daySummary({ scheduled, due, completed }: Day) {
  if (scheduled === 0) return 'No habits scheduled';
  if (due === 0) return `${scheduled} upcoming`;
  return `${completed} of ${due} due completed`;
}

function calendarMark({ scheduled, due, completed }: Day) {
  if (due > 0) return `${completed}/${due}`;
  return scheduled > 0 ? '›' : '–';
}

export function HabitMonthOverview({ habits, checkIns, quantityEntries, today, colors, onClose }: {
  habits: readonly Habit[];
  checkIns: CheckIns;
  quantityEntries?: QuantityEntries;
  today: Date;
  colors: Colors;
  onClose: () => void;
}) {
  const [selection, setSelection] = useState(today);
  const [showDateDetail, setShowDateDetail] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const month = summarizeHabitMonth(checkIns, habits, selection, today, quantityEntries);
  const gridFits = Math.min(width, 640) - 2 * contentPadding >= 7 * targetSize
    && fontScale <= 1.4 && month.days.every(({ due }) => due < 100);
  const monthLabel = selection.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const todayKey = localDateKey(today);
  const selectedKey = localDateKey(selection);
  const selected = month.days[selection.getDate() - 1];
  const firstColumn = (month.days[0].date.getDay() + 6) % 7;
  const rowCount = Math.ceil((firstColumn + month.days.length) / 7);

  function dateButton(day: Day, compact: boolean) {
    const isSelected = day.key === selectedKey;
    const isToday = day.key === todayKey;
    const dateLabel = fullDate(day.date);
    const summary = daySummary(day);
    return (
      <Pressable accessibilityRole="button" accessibilityState={{ selected: isSelected }}
        accessibilityLabel={`${dateLabel}, ${isToday ? 'today, ' : ''}${summary}`}
        onPress={() => {
          setSelection(day.date);
          setShowDateDetail(true);
        }}
        style={({ pressed }) => [styles.target, compact ? styles.cell : styles.dateListRow, {
          borderColor: isSelected ? colors.text : colors.border,
          backgroundColor: isSelected ? colors.text : isToday ? colors.currentDay : undefined,
        }, pressed && styles.pressed]}>
        <Text style={{ color: isSelected ? colors.background : colors.text, fontWeight: isToday || isSelected ? '700' : '400' }}>
          {compact ? day.date.getDate() : dateLabel}
        </Text>
        <Text style={[compact && styles.calendarMark, { color: isSelected ? colors.background : colors.muted }]}>
          {compact ? calendarMark(day) : summary}
        </Text>
      </Pressable>
    );
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={showDateDetail ? () => setShowDateDetail(false) : onClose}>
      <ScrollView style={[{ backgroundColor: colors.background }, showDateDetail && styles.hidden]}
        contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Month overview</Text>
          <Action label="Done" colors={colors} onPress={onClose} />
        </View>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{monthLabel}</Text>
          <View style={styles.navigation}>
            {monthStart(selection).getTime() !== monthStart(today).getTime() && (
              <Action label="This month" colors={colors} onPress={() => setSelection(today)} />
            )}
            <Action label="Previous month" arrow="‹" colors={colors} onPress={() => setSelection((date) => monthStart(date, -1))} />
            <Action label="Next month" arrow="›" colors={colors} onPress={() => setSelection((date) => monthStart(date, 1))} />
          </View>
        </View>
        <View style={[styles.summary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={{ color: colors.muted }}>Active habits</Text>
          <View style={styles.row}>
            <Text style={[styles.heading, { color: colors.text }]}>{month.completed} of {month.due} due completed</Text>
            <Text style={{ color: colors.text }}>{month.scheduled} scheduled</Text>
          </View>
          <Text style={{ color: colors.muted }}>Due through today. Scheduled includes upcoming dates.</Text>
        </View>
        {gridFits ? (
          <>
            <View style={styles.gridRow}>
              {weekdays.map((label, index) => (
                <Text key={index} style={[styles.weekday, { color: colors.muted }]}>{label}</Text>
              ))}
            </View>
            {Array.from({ length: rowCount }, (_, row) => (
              <View key={row} style={styles.gridRow}>
                {Array.from({ length: 7 }, (_, column) => {
                  const day = month.days[row * 7 + column - firstColumn];
                  return (
                    <View key={column} style={styles.column}>
                      {day && dateButton(day, true)}
                    </View>
                  );
                })}
              </View>
            ))}
            <Text style={[styles.legend, { color: colors.muted }]}>Completed/due   › Upcoming   – Rest</Text>
          </>
        ) : month.days.map((day) => (
          <View key={day.key}>{dateButton(day, false)}</View>
        ))}
      </ScrollView>
      {showDateDetail && (
        <ScrollView style={{ backgroundColor: colors.background }}
          contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
          <View style={styles.row}>
            <Action label="Back to month" colors={colors} onPress={() => setShowDateDetail(false)} />
            <Action label="Done" colors={colors} onPress={onClose} />
          </View>
          <Text accessibilityRole="header" style={[styles.dayHeading, { color: colors.text }]}>{fullDate(selected.date)}</Text>
          <Text style={{ color: colors.muted }}>{daySummary(selected)}.</Text>
          {selected.entries.map(({ id, label, status, detail }) => (
            <View key={id} accessible accessibilityLabel={[label, detail, status].filter(Boolean).join(', ')}
              style={[styles.row, styles.detailRow, { borderColor: colors.border }]}>
              <View style={styles.entryLabel}>
                <Text style={{ color: colors.text }}>{label}</Text>
                {detail && <Text style={{ color: colors.muted }}>{detail}</Text>}
              </View>
              <Text style={{ color: colors.muted }}>{status}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </Modal>
  );
}

function Action({ label, arrow, colors, onPress }: { label: string; arrow?: string; colors: Colors; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.target, styles.action, pressed && styles.pressed]}>
      <Text style={[arrow ? styles.arrow : styles.link, { color: colors.text }]}>{arrow ?? label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: contentPadding, paddingBottom: 28 },
  hidden: { display: 'none' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  title: { fontSize: 34, fontWeight: '700', flexShrink: 1 },
  heading: { fontSize: 18, fontWeight: '700', flexShrink: 1 },
  dayHeading: { fontSize: 24, fontWeight: '700', marginTop: 8, marginBottom: 4 },
  summary: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 12, gap: 4, marginBottom: 12 },
  navigation: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  gridRow: { flexDirection: 'row' },
  column: { flex: 1, minWidth: targetSize },
  weekday: { flex: 1, minWidth: targetSize, textAlign: 'center', paddingVertical: 6 },
  target: { minHeight: targetSize, minWidth: targetSize, justifyContent: 'center' },
  action: { alignItems: 'center', paddingHorizontal: 6 },
  link: { fontSize: 15, textDecorationLine: 'underline' },
  arrow: { fontSize: 26 },
  cell: { alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 8 },
  calendarMark: { fontSize: 12 },
  legend: { fontSize: 13, textAlign: 'center', marginTop: 10 },
  dateListRow: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 10, marginBottom: 4 },
  detailRow: { borderBottomWidth: StyleSheet.hairlineWidth, minHeight: targetSize, paddingVertical: 6 },
  entryLabel: { flexShrink: 1 },
  pressed: { opacity: 0.65 },
});
