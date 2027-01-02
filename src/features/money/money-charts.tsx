import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { localDateKey, parseLocalDate } from '../../dates/local-date';
import { moneyDateLabel, type MoneyColors } from './money-ui';
import { formatBaht, type Transaction } from './transaction';

export function monthWindow(start: string) {
  const date = parseLocalDate(start)!;
  date.setDate(1);
  const months = [localDateKey(date)];
  while (months.length < 6) {
    date.setMonth(date.getMonth() - 1);
    if (date.getFullYear() < 1) break;
    months.unshift(localDateKey(date));
  }
  return months;
}

export function OverviewButton({ colors, open }: { colors: MoneyColors; open: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Overview" onPress={open}
    style={({ pressed }) => [styles.button, { backgroundColor: pressed ? colors.border : colors.currentDay }]}>
    <Svg width={21} height={21} viewBox="0 0 24 24">
      <Path d="M10 3a9 9 0 1 0 11 11H10Z M14 2v8h8a9 9 0 0 0-8-8Z"
        fill="none" stroke={colors.text} strokeWidth={1.7} strokeLinejoin="round" />
    </Svg>
    <Text style={{ color: colors.text, fontWeight: '600', flexShrink: 1 }}>Overview</Text>
  </Pressable>;
}

export function MonthBars({ months, rows, colors, compact, select }: {
  months: string[]; rows: Transaction[]; colors: MoneyColors; compact: boolean; select: (date: string) => void;
}) {
  const totals = new Map<string, number>();
  for (const entry of rows) {
    const month = entry.dateKey.slice(0, 7);
    if (entry.kind === 'expense') totals.set(month, (totals.get(month) ?? 0) + entry.satang);
  }
  const max = Math.max(0, ...totals.values());
  if (!max) return null;
  const accent = colors.background === '#ffffff' ? '#ac4540' : '#f08b80';
  return <View style={[styles.bars, compact && styles.compactBars]}>
    {months.map((day, i) => {
      const active = i === months.length - 1;
      const amount = totals.get(day.slice(0, 7)) ?? 0;
      return <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: active }}
        accessibilityLabel={moneyDateLabel(day, { month: 'long', year: 'numeric' }) + ', spent ' + formatBaht(amount)}
        style={[styles.month, compact ? styles.compactMonth : styles.regularMonth]} onPress={() => { if (!active) select(day); }}>
        <View style={[styles.track, { borderColor: colors.border }]}>
          <View style={{ height: amount ? Math.max(4, 61 * amount / max) : 2, width: 12, borderRadius: 4,
            backgroundColor: amount ? accent : colors.border, opacity: active ? 1 : 0.66 }} />
        </View>
        <Text style={{ color: active ? colors.text : colors.muted, fontSize: 12, fontWeight: active ? '700' : '400' }}>
          {moneyDateLabel(day, { month: 'short' })}
        </Text>
        <Text style={{ color: active ? colors.text : colors.muted, fontSize: 11 }}>{day.slice(0, 4)}</Text>
      </Pressable>;
    })}
  </View>;
}

const hues = ['#D49A42', '#5AA3AB', '#CE746E', '#899B5F', '#A381B8', '#6D92CA', '#C27A99', '#99836D'];
export const categoryColor = (index: number) => hues[index % hues.length];

export function CategoryRing({ categories, spent, colors }: {
  categories: [string, number][]; spent: number; colors: MoneyColors;
}) {

  const circumference = 2 * Math.PI * 80;
  const offsets = [0];
  for (const [, amount] of categories) offsets.push(offsets[offsets.length - 1] + amount);
  return <View style={styles.ring} accessible accessibilityLabel={'Expenses ' + formatBaht(spent, true)}>
    <Svg width={204} height={204} viewBox="0 0 204 204">
      {!spent && <Circle cx={102} cy={102} r={80} fill="none" strokeWidth={30} stroke={colors.border} />}
      {categories.map(([category, amount], index) => {
        const arc = circumference * amount / spent;
        const start = circumference * offsets[index] / spent;
        const gap = categories.length === 1 ? 0 : Math.min(2, arc * 0.15);
        return <Circle key={category} cx={102} cy={102} r={80} fill="none" strokeWidth={30}
          stroke={categoryColor(index)} rotation={-90} origin="102,102"
          strokeDasharray={[arc - gap, circumference - arc + gap]} strokeDashoffset={-start} />;
      })}
    </Svg>
    <View style={styles.center}>
      <Text style={{ color: colors.muted, fontSize: 13 }}>Expenses</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={{ color: colors.text, fontSize: 20, fontWeight: '700' }}>
        {formatBaht(spent)}
      </Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  button: { minHeight: 44, maxWidth: '100%', flexShrink: 1, paddingHorizontal: 14, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 7 },
  bars: { flexDirection: 'row', marginBottom: 16 },
  compactBars: { flexWrap: 'wrap', rowGap: 12 },
  month: { alignItems: 'center', gap: 3 },
  regularMonth: { flex: 1 },
  compactMonth: { width: '33.333%' },
  track: { height: 68, width: '100%', alignItems: 'center', justifyContent: 'flex-end', borderBottomWidth: StyleSheet.hairlineWidth },
  ring: { alignSelf: 'center', marginVertical: 12, alignItems: 'center', justifyContent: 'center' },
  center: { position: 'absolute', width: 116, alignItems: 'center', gap: 4 },
});
