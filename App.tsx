import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, Pressable, ScrollView, StatusBar as NativeStatusBar, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { createCheckInSession } from './src/features/habits/checkInSession';
import {
  activeHabitsForWeek, type CheckIns, type Habit, checkInStatus, localDateKey, summarizeHabitWeek, untilMidnight, weekFor,
} from './src/features/habits/checkIns';
import { type HabitDraft, type HabitLifecycleChange, habitScheduleStart } from './src/features/habits/habitChanges';
import { HabitManagement, type ManagementPanel } from './src/features/habits/HabitManagement';
import { liftingWeek, weeklyLiftingGoal } from './src/features/habits/lifting';
import { palettes } from './src/features/habits/palette';
import { localCheckIns } from './src/storage/localCheckIns';

const marks = { Rest: '—', Later: '·', Done: '✓', Open: '○', Missed: '×' };
type Day = ReturnType<typeof weekFor>[number];

function useToday() {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timer);
      const now = new Date();
      setToday(now);
      timer = setTimeout(refresh, untilMidnight(now));
    }
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return today;
}

export default function App() {
  const [session] = useState(() => createCheckInSession(localCheckIns));
  const storage = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getServerSnapshot);
  useEffect(() => {
    void session.load();
  }, [session]);
  const [offset, setOffset] = useState(0);
  const [historySelection, setHistorySelection] = useState<{ id: string; fromManage: boolean } | null>(null);
  const [management, setManagement] = useState<ManagementPanel | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [showLifting, setShowLifting] = useState(false);
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const today = useToday();
  const weekDays = weekFor(today, offset);
  const habits = storage.habits ?? [];
  const history = habits.find(({ id }) => id === historySelection?.id);
  const weekHabits = activeHabitsForWeek(habits, weekDays);
  const gridWidth = Math.max(300, (150 + 50 * weekHabits.length) * fontScale);
  const showDayList = Boolean(history) || Math.min(width, 640) < gridWidth;
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  function openHistory(id: string, fromManage = false) {
    setManagement(null);
    setHistorySelection({ id, fromManage });
  }

  function closeHistory() {
    if (historySelection?.fromManage) setManagement({ kind: 'list' });
    setHistorySelection(null);
  }

  function closeManagement() {
    if (session.getSnapshot().phase !== 'ready') return;
    if (management?.kind === 'delete') {
      setManagement({ ...management, kind: 'archived' });
    } else {
      setManagement(management?.kind !== 'list' && management?.fromHistory === false ? { kind: 'list' } : null);
    }
  }

  function openHabitManagement(habitId: string | null, fromHistory: boolean) {
    const habit = habits.find(({ id }) => id === habitId);
    if (habit?.archived) setManagement({ kind: 'archived', habitId: habit.id, fromHistory });
    else setManagement({ kind: 'editor', habitId, fromHistory });
  }

  async function changeHabitLifecycle(change: HabitLifecycleChange) {
    const result = await session.changeHabitLifecycle(change);
    if (result.saved) setManagement(null);
    return result.error;
  }

  async function retryHabitLifecycle() {
    const result = await session.retryHabitLifecycle();
    if (result.saved) setManagement(null);
    return result.error;
  }

  function finishHabitSave(creating: boolean) {
    setManagement(null);
    if (creating) {
      setOffset(0);
      setShowReview(false);
    }
  }

  async function saveHabit(draft: HabitDraft) {
    if (management?.kind !== 'editor') return;
    const now = new Date();
    const creating = management.habitId === null;
    if (habitScheduleStart(now, creating) !== habitScheduleStart(today, creating)) {
      return 'The start date changed. Check the date and save again.';
    }
    const result = await session.saveHabit(draft, management.habitId, now);
    if (result.saved) finishHabitSave(creating);
    return result.error;
  }

  async function retryHabitSave() {
    if (management?.kind !== 'editor') return;
    const result = await session.retryHabitSave(new Date());
    if (result.saved) finishHabitSave(management.habitId === null);
    return result.error;
  }

  function historyButton(habit: Habit) {
    return (
      <Pressable key={habit.id} accessibilityRole="button" accessibilityLabel={habit.label + ' history'}
        onPress={() => openHistory(habit.id)}
        style={({ pressed }) => [showDayList ? styles.action : styles.gridCheckIn, pressed && styles.pressed]}>
        <Text style={[showDayList ? styles.link : styles.column, { color: colors.text }]}>{habit.label}</Text>
      </Pressable>
    );
  }

  function renderCheckIn({ date }: Day, habit: Habit, checkIns: CheckIns) {
    const status = checkInStatus(checkIns, date, habit, today);
    const unavailable = status === 'Later' || status === 'Rest';
    const disabled = unavailable || storage.phase !== 'ready';
    const mark = marks[status];
    const label = showDayList ? mark + '  ' + (history ? status : habit.label) : mark;
    const style = showDayList ? styles.habitItem : styles.checkMark;

    if (habit.archived) {
      return <Text key={habit.id} style={[style, { color: unavailable ? colors.muted : colors.text }]}>
        {label}
      </Text>;
    }

    return (
      <Pressable key={habit.id} accessibilityRole="checkbox" disabled={disabled}
        accessibilityLabel={[habit.label, shortDate(date), status].join(', ')}
        accessibilityState={{ checked: status === 'Done', disabled }}
        onPress={() => void session.toggle(date, habit, new Date())}
        style={({ pressed }) => [
          showDayList ? styles.listCheckIn : styles.gridCheckIn,
          pressed && styles.pressed,
        ]}>
        <Text style={[style, { color: unavailable ? colors.muted : colors.text }]}>{label}</Text>
      </Pressable>
    );
  }

  function renderLifting() {
    if (!storage.checkIns) return null;
    const { sessions, completed } = liftingWeek(storage.checkIns, weekDays);
    const currentSession = sessions.find(({ isToday }) => isToday);
    const progress = `${completed} of ${weeklyLiftingGoal} sessions`;
    const disabled = storage.phase !== 'ready';

    function action(day: (typeof sessions)[number], todayOnly = false) {
      const done = day.status === 'Completed';
      const label = done ? 'Undo' : 'Mark done';
      return (
        <Pressable accessibilityRole="button"
          accessibilityLabel={`${label}, lifting, ${todayOnly ? 'today' : shortDate(day.date)}`}
          accessibilityState={{ disabled }} disabled={disabled}
          onPress={() => {
            const now = new Date();
            // An outdated Today button must not edit yesterday as the screen rolls over.
            if (todayOnly && day.key !== localDateKey(now)) return;
            void session.setLifting(day.date, !done, now);
          }}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
          <Text style={[styles.link, { color: disabled ? colors.muted : colors.text }]}>{label}</Text>
        </Pressable>
      );
    }

    return (
      <View style={[styles.lifting, { borderColor: colors.border }]}>
        <View style={styles.liftingRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Lifting, ${progress}`}
            accessibilityState={{ expanded: showLifting }}
            onPress={() => setShowLifting((open) => !open)}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
            <Text style={[styles.liftingTitle, { color: colors.text }]}>{showLifting ? 'Lifting ⌄' : 'Lifting ›'}</Text>
            <Text style={{ color: colors.muted }}>{progress}</Text>
          </Pressable>
          {currentSession && action(currentSession, true)}
        </View>
        {showLifting && sessions.map((day) => (
          <View key={day.key} style={[styles.liftingRow, styles.divider, { borderColor: colors.border }]}>
            <View>
              <Text style={{ color: colors.text }}>
                {day.date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
              </Text>
              <Text style={{ color: colors.muted }}>{day.status}</Text>
            </View>
            {!day.future && action(day)}
          </View>
        ))}
      </View>
    );
  }

  function renderWeek(checkIns: CheckIns) {
    return <>
      {history && (
        <View style={styles.controls}>
          <Pressable accessibilityRole="button" style={styles.action} onPress={closeHistory}>
            <Text style={[styles.link, { color: colors.text }]}>
              {historySelection?.fromManage ? 'Back to manage' : showReview ? 'Back to week review' : 'All habits'}
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.action} disabled={storage.phase !== 'ready'}
            onPress={() => openHabitManagement(history.id, true)}>
            <Text style={[styles.link, { color: storage.phase === 'ready' ? colors.text : colors.muted }]}>
              {history.archived ? 'Restore or delete' : 'Edit habit'}
            </Text>
          </Pressable>
        </View>
      )}
      {history?.archived && <Text style={[styles.week, { color: colors.muted }]}>Archived · Read-only history</Text>}
      <Text style={[styles.week, { color: colors.muted }]}>{shortDate(weekDays[0].date)} – {shortDate(weekDays[6].date)}</Text>
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous week" style={styles.action}
          onPress={() => setOffset((value) => value - 1)}>
          <Text style={[styles.link, { color: colors.text }]}>‹ Previous</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.action} onPress={() => setOffset(0)}>
          <Text style={[styles.link, { color: colors.text }]}>This week</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Next week" style={styles.action}
          onPress={() => setOffset((value) => value + 1)}>
          <Text style={[styles.link, { color: colors.text }]}>Next ›</Text>
        </Pressable>
      </View>
      {showReview && !history ? renderReview(checkIns) : renderHabitChecks(checkIns)}
    </>;
  }

  function renderReview(checkIns: CheckIns) {
    return <>
      <Text accessibilityRole="header" style={[styles.reviewHeading, { color: colors.text }]}>Week review</Text>
      <View style={[styles.grid, { borderColor: colors.border, backgroundColor: colors.surface }]}>
        {weekHabits.map((habit, index) => {
          const { completed, due } = summarizeHabitWeek(checkIns, weekDays, habit, today);
          const progress = due ? `${completed} / ${due}` : 'No days due';
          const spokenProgress = due ? `${completed} of ${due} due days completed` : progress;

          return (
            <Pressable key={habit.id} accessibilityRole="button"
              accessibilityLabel={`${habit.label} history, ${spokenProgress}`}
              onPress={() => openHistory(habit.id)}
              style={({ pressed }) => [styles.row, styles.reviewRow,
                index > 0 && styles.divider, { borderColor: colors.border }, pressed && styles.pressed]}>
              <Text style={{ color: colors.text }}>{habit.label}</Text>
              <Text style={[styles.reviewProgress, { color: colors.text }]}>{progress} ›</Text>
            </Pressable>
          );
        })}
      </View>
    </>;
  }

  function renderHabitChecks(checkIns: CheckIns) {
    return <>
      {showDayList && !history && (
        <>
          <Text accessibilityRole="header" style={{ color: colors.muted }}>Habit history</Text>
          <View style={styles.controls}>{weekHabits.map(historyButton)}</View>
        </>
      )}
      <View style={[styles.grid, { borderColor: colors.border, backgroundColor: colors.surface }]}>
        {showDayList ? weekDays.map((day, index) => {
          const { date, isToday } = day;
          return (
            <View key={day.key} style={[styles.divider, {
              borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: isToday ? colors.currentDay : colors.surface,
            }]}>
              <Text accessibilityRole="header" style={[styles.dayHeading, { color: colors.text }]}>
                {date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}{isToday ? ' · Today' : ''}
              </Text>
              {(history ? [history] : weekHabits).map((habit) => renderCheckIn(day, habit, checkIns))}
            </View>
          );
        }) : (
          <>
            <View style={styles.row}>
              <Text style={[styles.day, { color: colors.muted }]}>Day</Text>
              {weekHabits.map(historyButton)}
            </View>
            {weekDays.map((day) => {
              const { date, isToday } = day;
              return (
                <View key={day.key} style={[styles.row, styles.divider, {
                  borderColor: colors.border,
                  backgroundColor: isToday ? colors.currentDay : colors.surface,
                }]}>
                  <Text accessibilityLabel={isToday ? 'Today, ' + date.toLocaleDateString(undefined, { weekday: 'long' }) : undefined}
                    style={[styles.day, { color: colors.text, fontWeight: isToday ? '700' : '400' }]}>
                    {date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
                  </Text>
                  {weekHabits.map((habit) => renderCheckIn(day, habit, checkIns))}
                </View>
              );
            })}
          </>
        )}
      </View>
      {!history && <Text style={[styles.week, { color: colors.muted }]}>✓ Done   ○ Open   × Missed   — Rest   · Later</Text>}
    </>;
  }

  const messages = {
    idle: 'Loading check-ins…',
    loading: 'Loading check-ins…',
    loadError: 'Couldn’t load saved check-ins.',
    ready: null,
    saving: 'Saving check-in…',
    saveError: 'Couldn’t save the check-in change.',
  };
  const retry = storage.phase === 'loadError' ? session.load : session.retrySave;
  const managementWrite = (storage.phase === 'saving' || storage.phase === 'saveError') && storage.pending.kind !== 'checkIn'
    ? storage : null;

  return <>
    <ScrollView
      key={history?.id ?? 'habits'}
      contentInsetAdjustmentBehavior="automatic"
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Text style={[styles.date, { color: colors.muted }]}>
        {today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
      </Text>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          {history ? history.label + ' history' : 'Habits'}
        </Text>
        {!history && storage.checkIns && (
          <View style={styles.titleActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={showReview ? 'Back to habits' : 'Review week'}
              onPress={() => setShowReview((visible) => !visible)}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text style={[styles.link, { color: colors.text }]}>{showReview ? 'Back' : 'Review'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Manage habits" disabled={storage.phase !== 'ready'}
              onPress={() => setManagement({ kind: 'list' })}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text style={[styles.link, { color: storage.phase === 'ready' ? colors.text : colors.muted }]}>Manage</Text>
            </Pressable>
          </View>
        )}
      </View>
      {!managementWrite && messages[storage.phase] && (
        <Text accessibilityLiveRegion="polite" style={[styles.week, { color: colors.text }]}>
          {messages[storage.phase]}
        </Text>
      )}
      {!managementWrite && (storage.phase === 'loadError' || storage.phase === 'saveError') && (
        <Pressable accessibilityRole="button" style={styles.action} onPress={() => void retry()}>
          <Text style={[styles.link, { color: colors.text }]}>
            {storage.phase === 'loadError' ? 'Retry loading' : 'Retry save'}
          </Text>
        </Pressable>
      )}
      {storage.checkIns && renderWeek(storage.checkIns)}
      {!history && renderLifting()}
    </ScrollView>
    {management && storage.checkIns && (
      <HabitManagement colors={colors} habits={habits} checkIns={storage.checkIns} panel={management} today={today}
        phase={managementWrite?.phase ?? 'ready'} lifecyclePending={managementWrite?.pending.kind === 'lifecycle'}
        onBack={closeManagement} onHistory={(id) => openHistory(id, true)}
        onEdit={(habitId) => openHabitManagement(habitId, false)}
        onRequestDelete={() => {
          if (management.kind === 'archived') setManagement({ ...management, kind: 'delete' });
        }}
        onSave={saveHabit} onRetry={retryHabitSave}
        onLifecycleChange={changeHabitLifecycle} onRetryLifecycle={retryHabitLifecycle} />
    )}
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingBottom: 28,
    paddingTop: Platform.OS === 'android' ? (NativeStatusBar.currentHeight ?? 0) + 16 : 16,
  },
  date: { fontSize: 14 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, marginTop: 8 },
  titleActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  title: { fontSize: 34, fontWeight: '700', flexShrink: 1 },
  week: { fontSize: 16, marginTop: 8 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8, marginBottom: 8 },
  action: { minHeight: 44, minWidth: 44, maxWidth: '100%', justifyContent: 'center' },
  link: { fontSize: 15, textDecorationLine: 'underline' },
  pressed: { opacity: 0.65 },
  grid: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: 'hidden' },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  reviewHeading: { fontSize: 18, fontWeight: '700', marginBottom: 8 },
  reviewRow: { flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12, paddingHorizontal: 16 },
  reviewProgress: { fontWeight: '700' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  day: { flex: 1, fontSize: 13 },
  column: { fontSize: 12, textAlign: 'center', textDecorationLine: 'underline' },
  dayHeading: { fontSize: 16, fontWeight: '700', paddingHorizontal: 16, paddingTop: 14 },
  gridCheckIn: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  listCheckIn: { minHeight: 44, justifyContent: 'center' },
  checkMark: { fontSize: 16, textAlign: 'center' },
  habitItem: { fontSize: 16, paddingHorizontal: 16, paddingVertical: 14 },
  lifting: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 16 },
  liftingRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, paddingVertical: 8 },
  liftingTitle: { fontSize: 16, fontWeight: '700' },
});
