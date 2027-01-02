import { router, Tabs, usePathname } from 'expo-router';
import { BottomTabBar } from 'expo-router/js-tabs';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, type ColorValue, Modal, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RestoreContext } from '../features/backup/restore-context';
import { localHabitReminders } from '../features/habits/local-habit-reminders';
import { WeekReviewContext, type WeekReviewRequest } from '../features/habits/week-review-context';
import { MoreDrawer } from '../features/more/more-drawer';
import { createMoreSwipeResponder } from '../features/more/more-swipe-responder';
import { localNutrition } from '../storage/local-nutrition';
import { SyncDraftOpenError, type SyncSection } from '../storage/private-sync';
import { palettes } from '../theme/palette';

function TabCaption({ label, color, focused = false }: { label: string; color: ColorValue; focused?: boolean }) {
  return (
    <View style={styles.tabCaption}>
      <View testID={focused ? 'active-tab-indicator' : undefined}
        style={[styles.tabIndicator, focused && { backgroundColor: color }]} />
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
        style={[styles.tabLabel, { color, fontWeight: focused ? '700' : '500' }]}>{label}</Text>
    </View>
  );
}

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
  const moreActive = ['/notes', '/reflection', '/backup'].includes(pathname);
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      pending = false;
      setReduceMotion(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (pending) setReduceMotion(enabled);
    }).catch(() => {});
    return () => { pending = false; subscription.remove(); };
  }, []);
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
            pointerEvents={moreOpen || syncBlocking ? 'none' : 'auto'}
            {...(moreOpen || syncBlocking ? {} : moreSwipe.panHandlers)}>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Tabs tabBar={(props) => (
              <View style={[styles.tabBar, { backgroundColor: colors.background, borderColor: colors.border }]}>
                <View style={styles.mainTabs}>
                  <BottomTabBar {...props} insets={{ ...props.insets, left: 0, right: 0 }} />
                </View>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: moreOpen, selected: moreActive || undefined }}
                  onPress={() => setMoreOpen(true)} style={({ pressed }) => [styles.moreTab, {
                    paddingBottom: props.insets.bottom,
                    backgroundColor: pressed ? colors.currentDay : colors.background,
                  }]}>
                  <View pointerEvents="none" style={[styles.moreOutline,
                    { borderColor: colors.muted, bottom: props.insets.bottom + 4 }]} />
                  <TabCaption label="More" color={moreActive ? colors.text : colors.muted} focused={moreActive} />
                </Pressable>
              </View>
            )} screenOptions={{
              headerShown: false,
              animation: 'fade',
              transitionSpec: reduceMotion ? { animation: 'timing', config: { duration: 0 } } : undefined,
              tabBarActiveTintColor: colors.text,
              tabBarInactiveTintColor: colors.muted,
              tabBarStyle: [styles.nativeTabBar, { backgroundColor: colors.background }],
              tabBarIcon: () => null,
              tabBarIconStyle: styles.hiddenIcon,
              tabBarLabelPosition: 'below-icon',
              tabBarLabel: ({ children, color, focused }) => (
                <TabCaption label={children} color={color} focused={focused} />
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
        {moreOpen && <MoreDrawer colors={colors} pathname={pathname} onClose={() => setMoreOpen(false)} onOpenWeekReview={openWeekReview} />}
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
  tabBar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10 },
  mainTabs: { flex: 4 },
  nativeTabBar: { borderTopWidth: 0, elevation: 0 },
  moreTab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  moreOutline: { position: 'absolute', top: 4, left: 4, right: 4, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  hiddenIcon: { display: 'none' },
  // The below-icon button starts its children at the top. Center the caption in the space it fills.
  tabCaption: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', alignSelf: 'stretch', gap: 5 },
  tabIndicator: { width: 24, height: 3, borderRadius: 2 },
  tabLabel: { fontSize: 13, textAlign: 'center' },
  syncProgress: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 12 },
});
