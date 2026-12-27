import { StyleSheet, Text, View } from 'react-native';

import { palettes } from '../../theme/palette';
import { formatNutrient, type Nutrients } from './meal';
import { targetStatus, type NutritionTargets } from './targets';

const radius = 59;
const diameter = radius * 2;

export function NutritionSummary({ eaten, targets, workout, colors }: {
  eaten: Nutrients;
  targets: NutritionTargets;
  workout: 'planned' | 'completed' | null;
  colors: typeof palettes.ink;
}) {
  const target = workout === 'completed' ? targets.workout : targets.rest;
  const scale = workout ? Math.max(targets.rest[0], targets.workout[0]) : target[0];
  const rotation = Math.min(1, eaten[0] / scale) * 360;
  return <View style={styles.summary}>
    <View style={styles.hero}>
      <View style={[styles.dial, { backgroundColor: colors.border }]}>
        {(['right', 'left'] as const).map((side) => {
          const right = side === 'right';
          const degrees = right ? Math.min(rotation, 180) : Math.max(rotation, 180);
          return <View importantForAccessibility="no-hide-descendants" key={side} style={[styles.clip, { left: right ? radius : 0 }]}>
            <View style={[styles.disk, { left: right ? -radius : 0, transform: [{ rotate: `${degrees}deg` }] }]}>
              <View style={[styles.half, { backgroundColor: colors.text }]} />
            </View>
          </View>;
        })}
        <View style={[styles.dialCenter, { backgroundColor: colors.background }]}>
          <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.total, { color: colors.text }]}>{formatNutrient(eaten[0])}</Text>
          <Text style={{ color: colors.muted }}>kcal eaten</Text>
        </View>
        {workout && [targets.rest[0], targets.workout[0]].map((goal, index) => {
          const angle = 2 * Math.PI * goal / scale;
          const distance = radius - 3.5;
          const size = index === 0 ? 7 : 5;
          return <View key={index} style={[styles.marker, { width: size, height: size, borderRadius: size / 2,
            left: radius + Math.sin(angle) * distance - size / 2, top: radius - Math.cos(angle) * distance - size / 2,
            backgroundColor: index === 0 ? colors.text : colors.background, borderColor: colors.text }]} />;
        })}
      </View>
      <View style={styles.metric}>
        <Text style={{ color: colors.muted }}>{workout === 'completed' ? 'Rest' : 'Rest · Active'}</Text>
        <Text style={[styles.number, { color: colors.text }]}>{targetStatus(eaten[0], targets.rest[0])}</Text>
        <Text style={{ color: colors.muted }}>of {formatNutrient(targets.rest[0])} kcal</Text>
        {workout && <>
          <Text style={{ color: colors.muted }}>{workout === 'planned' ? 'Workout · Planned' : 'Workout · Active'}</Text>
          <Text style={[styles.number, { color: colors.text }]}>{targetStatus(eaten[0], targets.workout[0])}</Text>
          <Text style={{ color: colors.muted }}>of {formatNutrient(targets.workout[0])} kcal</Text>
        </>}
      </View>
    </View>
    <View style={styles.macros}>
      {(['Protein', 'Carbs', 'Fat'] as const).map((label, macro) => {
        const index = macro + 1;
        return <View key={label} style={styles.metric}>
          <Text style={{ color: colors.text }}>{label}</Text>
          <Text style={[styles.number, { color: colors.text }]}>{formatNutrient(eaten[index])} g</Text>
          <Text style={{ color: colors.muted }}>of {formatNutrient(target[index])} g</Text>
          <View style={[styles.track, { backgroundColor: colors.border }]}>
            <View style={[styles.track, { backgroundColor: colors.text, width: `${Math.min(100, eaten[index] / target[index] * 100)}%` }]} />
          </View>
          <Text style={{ color: colors.muted }}>{targetStatus(eaten[index], target[index])}</Text>
        </View>;
      })}
    </View>
    <Text style={{ color: colors.muted }}>{formatNutrient(eaten[1] * 4)} kcal from protein</Text>
  </View>;
}

const styles = StyleSheet.create({
  summary: { gap: 16, paddingVertical: 8 },
  hero: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 18 },
  dial: { width: diameter, height: diameter, borderRadius: radius },
  clip: { position: 'absolute', width: radius, height: diameter, overflow: 'hidden' },
  disk: { width: diameter, height: diameter, borderRadius: radius, overflow: 'hidden' },
  half: { width: radius, height: diameter },
  marker: { position: 'absolute', borderWidth: 1 },
  dialCenter: { position: 'absolute', top: 7, right: 7, bottom: 7, left: 7, borderRadius: radius, alignItems: 'center', justifyContent: 'center', padding: 4 },
  total: { fontSize: 24, fontWeight: '700' },
  number: { fontSize: 17, fontWeight: '600' },
  metric: { minWidth: 82, flexGrow: 1, flexBasis: 82, gap: 4 },
  macros: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  track: { borderRadius: 4, height: 4 },
});
