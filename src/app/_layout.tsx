import { router, Tabs, usePathname } from 'expo-router';
import { BottomTabBar } from 'expo-router/js-tabs';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RestoreContext } from '../features/backup/restore-context';
import { localHabitReminders } from '../features/habits/local-habit-reminders';
import { WeekReviewContext, type WeekReviewRequest } from '../features/habits/week-review-context';
import { MoreDrawer } from '../features/more/more-drawer';
import { createMoreSwipeResponder } from '../features/more/more-swipe-responder';
import { localNutrition } from '../storage/local-nutrition';
import { SyncDraftOpenError, type SyncSection } from '../storage/private-sync';
import { palettes } from '../theme/palette';

export default function RootLayout() {
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const navigationTheme = dark ? DarkTheme : DefaultTheme;
  const [revision, setRevision] = useState(0);
  const [synced, setSynced] = useState<Partial<Record<SyncSection, number>>>({});
  const [syncBlocking, setSyncBlocking] = useState(false);
  const openEdits = useRef(new Map<symbol, SyncSection>());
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
  }, [revision, synced.habits]);

  function onRestored() {
    setRevision((value) => value + 1);
  }

  function onSynced(sections: readonly SyncSection[]) {
    setSynced((previous) => {
      const next = { ...previous };
      for (const section of sections) next[section] = (next[section] ?? 0) + 1;
      return next;
    });
  }

  function beforeSyncApply(sections: readonly SyncSection[]) {
    if ([...openEdits.current.values()].some((section) => sections.includes(section))) {
      throw new SyncDraftOpenError('Finish or discard your open edits before applying the cloud version.');
    }
  }

  const registerEdit = useCallback((section: SyncSection) => {
    const id = Symbol();
    openEdits.current.set(id, section);
    return () => { openEdits.current.delete(id); };
  }, []);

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
      <RestoreContext.Provider value={{ revision, synced, onRestored, onSynced, beforeSyncApply, setSyncBlocking, registerEdit }}>
        <WeekReviewContext.Provider value={reviewRequest}>
          <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: colors.background }]}
            accessibilityElementsHidden={moreOpen || syncBlocking}
            importantForAccessibility={moreOpen || syncBlocking ? 'no-hide-descendants' : 'auto'}
            pointerEvents={syncBlocking ? 'none' : 'auto'}
            {...(syncBlocking ? {} : moreSwipe.panHandlers)}>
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
        {syncBlocking && (
          <Modal presentationStyle="fullScreen" onRequestClose={() => {}} testID="private-sync-progress">
            <View accessibilityViewIsModal style={[styles.syncProgress, { backgroundColor: colors.background }]}>
              <ActivityIndicator color={colors.text} />
              <Text accessibilityLiveRegion="polite" style={[styles.tabLabel, { color: colors.text }]}>
                Updating private cloud sync…
              </Text>
            </View>
          </Modal>
        )}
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
  syncProgress: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 12 },
});
