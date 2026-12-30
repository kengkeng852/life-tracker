import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { palettes } from '../../theme/palette';
import { formatNutrient, type Nutrients } from './meal';
import { targetStatus } from './targets';

const radius = 80;
const diameter = radius * 2;
const stroke = 8;

export function NutritionSummary({ eaten, target, colors, compact = false }: {
  eaten: Nutrients;
  target: Nutrients;
  colors: typeof palettes.ink;
  compact?: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = compact || fontScale > 1.25 || width < 340;
  const rotation = Math.min(1, eaten[0] / target[0]) * 360;
  const angle = (rotation - 90) * Math.PI / 180;
  const end = { left: radius - stroke / 2 + (radius - stroke / 2) * Math.cos(angle), top: radius - stroke / 2 + (radius - stroke / 2) * Math.sin(angle) };
  const energy = formatNutrient(eaten[0]);
  const goal = 'of ' + formatNutrient(target[0]) + ' kcal';
  return <View style={styles.summary}>
    <View style={stacked ? styles.stack : styles.hero}>
      {stacked ? <Text style={[compact ? styles.number : styles.total, { color: colors.text }]}>{energy} <Text>{goal}</Text></Text> : (
        <View style={[styles.dial, { backgroundColor: colors.border }]}>
          {(['right', 'left'] as const).map((side) => {
            const right = side === 'right';
            const degrees = right ? Math.min(rotation, 180) : Math.max(rotation, 180);
            return <View key={side} style={[styles.clip, { left: right ? radius : 0 }]}>
              <View style={[styles.disk, { left: right ? -radius : 0, transform: [{ rotate: degrees + 'deg' }] }]}>
                <View style={[styles.half, { backgroundColor: colors.text }]} />
              </View>
            </View>;
          })}
          <View style={[styles.dialCenter, { backgroundColor: colors.background }]}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.total, { color: colors.text }]}>{energy}</Text>
            <Text style={[styles.goal, { color: colors.muted }]}>{goal}</Text>
          </View>
          {rotation > 0 && <>
            <View style={[styles.cap, { backgroundColor: colors.text, top: 0, left: radius - stroke / 2 }]} />
            <View style={[styles.cap, end, { backgroundColor: colors.text }]} />
          </>}
        </View>
      )}
      <View style={stacked ? styles.stack : styles.macros}>
        {(['Protein', 'Carbs', 'Fat'] as const).map((label, macro) => {
          const index = macro + 1;
          return <View key={label} style={stacked ? [styles.row, { borderColor: colors.border }] : styles.metric}>
            <Text style={{ color: colors.muted }}>{label}</Text>
            <View style={stacked ? styles.macroAlign : undefined}>
              <Text style={[styles.number, { color: colors.text }]}>{formatNutrient(eaten[index])} g</Text>
              <Text style={[styles.goal, { color: colors.muted }]}>of {formatNutrient(target[index])} g</Text>
            </View>
          </View>;
        })}
      </View>
    </View>
    <View style={styles.rowWrap}>
      <Text style={{ color: colors.muted }}>Daily energy</Text>
      <Text style={{ color: colors.text }}>{targetStatus(eaten[0], target[0])}</Text>
    </View>
    <Text style={[styles.goal, { color: colors.muted }]}>{formatNutrient(eaten[1] * 4)} kcal from protein</Text>
  </View>;
}

const styles = StyleSheet.create({
  summary: { gap: 8, paddingVertical: 8 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  stack: { gap: 8 },
  dial: { width: diameter, height: diameter, borderRadius: radius },
  clip: { position: 'absolute', width: radius, height: diameter, overflow: 'hidden' },
  disk: { width: diameter, height: diameter, borderRadius: radius, overflow: 'hidden' },
  half: { width: radius, height: diameter },
  dialCenter: { position: 'absolute', top: stroke, right: stroke, bottom: stroke, left: stroke, borderRadius: radius, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  cap: { position: 'absolute', width: stroke, height: stroke, borderRadius: stroke / 2 },
  total: { fontSize: 27, fontWeight: '700', fontVariant: ['tabular-nums'] },
  goal: { fontSize: 12 },
  number: { fontSize: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  macros: { flex: 1, gap: 8 },
  metric: { gap: 2 },
  macroAlign: { alignItems: 'flex-end', flexShrink: 1 },
  row: { minHeight: 44, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
});
