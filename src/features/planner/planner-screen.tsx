import { ScrollView, StyleSheet, Text, useColorScheme } from 'react-native';

import { useToday } from '../../dates/use-today';
import { palettes } from '../../theme/palette';

export default function PlannerScreen() {
  const today = useToday();
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;

  return (
    <ScrollView style={[styles.screen, { backgroundColor: colors.background }]} contentContainerStyle={styles.content}>
      <Text accessibilityLabel={today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        style={[styles.date, { color: colors.muted }]}>
        {today.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
      </Text>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Planner</Text>
      <Text style={[styles.empty, { color: colors.muted }]}>No plans for today.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 28 },
  date: { fontSize: 13, textAlign: 'center' },
  title: { fontSize: 34, fontWeight: '700', marginTop: 8 },
  empty: { fontSize: 16, marginTop: 12 },
});
