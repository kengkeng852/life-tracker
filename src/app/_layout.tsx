import { router, Tabs, usePathname } from 'expo-router';
import { BottomTabBar } from 'expo-router/js-tabs';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RestoreContext } from '../features/backup/restore-context';
import { localHabitReminders } from '../features/habits/local-habit-reminders';
import { WeekReviewContext, type WeekReviewRequest } from '../features/habits/week-review-context';
import { MoreDrawer } from '../features/more/more-drawer';
import { createMoreSwipeResponder } from '../features/more/more-swipe-responder';
import { localNutrition } from '../storage/local-nutrition';
import { palettes } from '../theme/palette';

export default function RootLayout() {
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const navigationTheme = dark ? DarkTheme : DefaultTheme;
  const [revision, setRevision] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [reviewRequest, setReviewRequest] = useState<WeekReviewRequest | null>(null);
  const pathname = usePathname();
  const moreSwipe = useMemo(() => createMoreSwipeResponder(pathname, () => setMoreOpen(true)), [pathname]);

  useEffect(() => {
    void localNutrition.prepareTargets().catch(() => {});
  }, []);

  useEffect(() => {
    void localHabitReminders.refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void localHabitReminders.refresh();
    });
    return () => subscription.remove();
  }, [revision]);

  function onRestored() {
    setRevision((value) => value + 1);
  }

  function openWeekReview() {
    setReviewRequest({ onOpened: () => setReviewRequest(null) });
    router.navigate('/');
  }

  return (
    <ThemeProvider value={{
      ...navigationTheme,
      colors: {
        ...navigationTheme.colors,
        background: colors.background,
        card: colors.surface,
        border: colors.border,
        primary: colors.text,
        text: colors.text,
      },
    }}>
      <RestoreContext.Provider value={{ revision, onRestored }}>
        <WeekReviewContext.Provider value={reviewRequest}>
          <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: colors.background }]}
            accessibilityElementsHidden={moreOpen} importantForAccessibility={moreOpen ? 'no-hide-descendants' : 'auto'}
            {...moreSwipe.panHandlers}>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Tabs tabBar={(props) => (
              <View style={[styles.tabBar, { backgroundColor: colors.surface }]}>
                <View style={styles.mainTabs}>
                  <BottomTabBar {...props} />
                </View>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: moreOpen }}
                  onPress={() => setMoreOpen(true)} style={({ pressed }) => [styles.moreTab, {
                    borderColor: colors.border,
                    paddingBottom: props.insets.bottom,
                    backgroundColor: pressed ? colors.currentDay : colors.surface,
                  }]}>
                  <Text style={[styles.tabLabel, { color: colors.muted, fontWeight: '500' }]}>More</Text>
                </Pressable>
              </View>
            )} screenOptions={{
              headerShown: false,
              tabBarActiveTintColor: colors.text,
              tabBarInactiveTintColor: colors.muted,
              tabBarActiveBackgroundColor: colors.currentDay,
              tabBarIcon: () => null,
              tabBarIconStyle: styles.hiddenIcon,
              tabBarLabelPosition: 'beside-icon',
              tabBarLabel: ({ children, color, focused }) => (
                <Text style={[styles.tabLabel, { color, fontWeight: focused ? '700' : '500' }]}>{children}</Text>
              ),
            }}>
              <Tabs.Screen name="index" options={{ title: 'Habits', tabBarAccessibilityLabel: 'Habits' }} />
              <Tabs.Screen name="planner" options={{ title: 'Planner', tabBarAccessibilityLabel: 'Planner' }} />
              <Tabs.Screen name="nutrition" options={{ title: 'Nutrition', tabBarAccessibilityLabel: 'Nutrition' }} />
              <Tabs.Screen name="money" options={{ title: 'Money', tabBarAccessibilityLabel: 'Money' }} />
              <Tabs.Screen name="notes" options={{ title: 'Notes', href: null }} />
              <Tabs.Screen name="reflection" options={{ title: 'Reflection', href: null }} />
              <Tabs.Screen name="backup" options={{ title: 'Backup', href: null }} />
            </Tabs>
          </SafeAreaView>
        </WeekReviewContext.Provider>
        {moreOpen && <MoreDrawer colors={colors} onClose={() => setMoreOpen(false)} onOpenWeekReview={openWeekReview} />}
      </RestoreContext.Provider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  tabBar: { flexDirection: 'row' },
  mainTabs: { flex: 4 },
  moreTab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  hiddenIcon: { display: 'none' },
  tabLabel: { fontSize: 15, textAlign: 'center' },
});
