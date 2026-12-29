import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { localDateKey, parseLocalDate } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { PlannerAction, PlannerMonth, plannerDateCaption } from '../../features/planner/planner-calendar';
import { palettes } from '../../theme/palette';

export default function PlannerCalendarRoute() {
  const today = useToday();
  const { date: key } = useLocalSearchParams<{ date?: string }>();
  const selected = (typeof key === 'string' ? parseLocalDate(key) : null) ?? today;
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <View style={styles.bar}>
        <PlannerAction colors={colors} label="Back" onPress={() =>
          router.dismissTo({ pathname: '/planner', params: { date: typeof key === 'string' && parseLocalDate(key) ? key : undefined } })
        }>{'‹ Back'}</PlannerAction>
        <Text style={[styles.caption, { color: colors.muted }]}>{plannerDateCaption(selected)}</Text>
      </View>
      <PlannerMonth colors={colors} date={selected}
        onSelect={(date) => router.dismissTo({ pathname: '/planner', params: { date: localDateKey(date) } })} />
      <PlannerAction colors={colors} label="Go to today" primary onPress={() => router.dismissTo('/planner')}>Today</PlannerAction>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 22, paddingBottom: 24 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  caption: { flexShrink: 1, fontSize: 14 },
});
