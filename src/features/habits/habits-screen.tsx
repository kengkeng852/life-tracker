import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { useToday } from '../../dates/use-today';
import { localNutrition } from '../../storage/local-nutrition';
import { localCheckIns } from '../../storage/localCheckIns';
import { palettes } from '../../theme/palette';
import { useSyncEdit } from '../backup/restore-context';
import { createCheckInSession } from './checkInSession';
import {
  activeHabitsForWeek, type CheckIns, type Habit, checkInStatus, habitScheduleFor, localDateKey, summarizeHabitWeek, weekFor,
} from './checkIns';
import { type HabitDraft, type HabitLifecycleChange, habitScheduleStart } from './habitChanges';
import { HabitManagement, type ManagementPanel } from './HabitManagement';
import { HabitMonthOverview } from './HabitMonthOverview';
import { HabitReminders } from './HabitReminders';
import { liftingId, liftingWeek, weeklyLiftingGoal } from './lifting';
import { LiftingPlans } from './lifting-plans';
import { localHabitReminders } from './local-habit-reminders';
import { formatQuantityAmount, formatQuantityProgress, isQuantityAmount } from './quantity';
import type { WeekReviewRequest } from './week-review-context';

const marks = { Rest: '—', Later: '·', Done: '✓', Open: '', Missed: '×', Partial: '◐' };
const horizontalPadding = 20;
type Day = ReturnType<typeof weekFor>[number];

export default function HabitsScreen({ reviewRequest = null }: { reviewRequest?: WeekReviewRequest | null } = {}) {
  const [session] = useState(() => createCheckInSession({
    ...localCheckIns,
    async save(change) {
      // Preserve pre-upgrade lifting history before a completion or undo can change it.
      if (change.habitId === liftingId) await localNutrition.prepareTargets();
      return localCheckIns.save(change);
    },
  }));
  const storage = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getServerSnapshot);
  useEffect(() => {
    void session.load();
  }, [session]);
  const [offset, setOffset] = useState(0);
  const [historySelection, setHistorySelection] = useState<{ id: string; fromManage: boolean } | null>(null);
  const [management, setManagement] = useState<ManagementPanel | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [showMonth, setShowMonth] = useState(false);
  const [showReminders, setShowReminders] = useState(false);
  const [quantityError, setQuantityError] = useState<string>();
  const [openedReviewRequest, setOpenedReviewRequest] = useState<WeekReviewRequest | null>(null);
  if (reviewRequest && reviewRequest !== openedReviewRequest) {
    setOpenedReviewRequest(reviewRequest);
    setHistorySelection(null);
    setShowMonth(false);
    setShowReminders(false);
    setShowReview(true);
  }
  useEffect(() => {
    reviewRequest?.onOpened();
  }, [reviewRequest]);
  const [showLifting, setShowLifting] = useState(false);
  useSyncEdit('habits', Boolean(management && management.kind !== 'list') || showReminders
    || storage.phase === 'saving' || storage.phase === 'saveError');
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const today = useToday();
  const weekDays = weekFor(today, offset);
  const habits = storage.habits ?? [];
  const history = habits.find(({ id }) => id === historySelection?.id);
  const weekHabits = activeHabitsForWeek(habits, weekDays);
  const dayColumnWidth = Math.ceil(96 * fontScale);
  const gridWidth = dayColumnWidth + Math.max(44, 54 * fontScale) * weekHabits.length;
  const showDayList = Boolean(history) || weekHabits.some(({ quantity }) => quantity)
    || Math.min(width, 640) - 2 * horizontalPadding < gridWidth;
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const monthDay = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const firstDay = weekDays[0].date;
  const lastDay = weekDays[6].date;
  const weekDate = [firstDay, lastDay].some((date) => date.getFullYear() === today.getFullYear()) ? monthDay : shortDate;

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
    void localHabitReminders.refresh();
    if (result.saved) setManagement(null);
    return result.error;
  }

  async function retryHabitLifecycle() {
    const result = await session.retryHabitLifecycle();
    void localHabitReminders.refresh();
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
    void localHabitReminders.refresh();
    if (result.saved) finishHabitSave(creating);
    return result.error;
  }

  async function retryHabitSave() {
    if (management?.kind !== 'editor') return;
    const result = await session.retryHabitSave(new Date());
    void localHabitReminders.refresh();
    if (result.saved) finishHabitSave(management.habitId === null);
    return result.error;
  }

  function historyButton(habit: Habit) {
    return (
      <Pressable key={habit.id} accessibilityRole="button" accessibilityLabel={habit.label + ' history'}
        onPress={() => openHistory(habit.id)}
        style={({ pressed }) => [showDayList ? styles.action : styles.gridCheckIn, pressed && styles.pressed]}>
        <Text style={[showDayList ? styles.link : styles.column, { color: showDayList ? colors.text : colors.muted }]}>{habit.label}</Text>
      </Pressable>
    );
  }

  function renderQuantity(day: Day, habit: Habit, checkIns: CheckIns) {
    const { date, key } = day;
    const { id, label, quantity } = habit;
    if (!quantity) return null;
    const entry = storage.quantityEntries?.get(key)?.get(id);
    const status = checkInStatus(checkIns, date, habit, today, storage.quantityEntries);
    const recorded = entry?.amount ?? 0;
    const progress = status === 'Rest' && recorded === 0 ? undefined
      : formatQuantityProgress(status === 'Later' ? 0 : recorded, habitScheduleFor(habit, key)?.target, quantity.unit);
    const statusLabel = status === 'Later' ? 'Upcoming' : status;
    const editable = status !== 'Rest' && status !== 'Later' && !habit.archived;
    const available = isQuantityAmount(recorded + quantity.increment);
    const increment = `${formatQuantityAmount(quantity.increment)} ${quantity.unit}`;

    function change(action: 'add' | 'undo') {
      setQuantityError(undefined);
      void session.changeQuantity(date, id, action, new Date()).then(({ error }) => setQuantityError(error));
    }

    return (
      <View key={id} style={[styles.listCheckIn, styles.quantityRow]}>
        <View accessible accessibilityLabel={[label, shortDate(date), progress, statusLabel].filter(Boolean).join(', ')}
          style={styles.quantityLabel}>
          <Text style={[styles.habitItem, { color: colors.text }]}>{label}</Text>
          <Text style={{ color: colors.muted }}>{[progress, statusLabel].filter(Boolean).join(' · ')}</Text>
        </View>
        {editable && (
          <View style={styles.quantityActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Add ${increment}, ${label}, ${shortDate(date)}`}
              accessibilityState={{ disabled: !available || storage.phase !== 'ready' }}
              disabled={!available || storage.phase !== 'ready'} onPress={() => change('add')}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text style={[styles.link, { color: available && storage.phase === 'ready' ? colors.text : colors.muted }]}>
                {available ? '+' + increment : 'Limit reached'}
              </Text>
            </Pressable>
            {entry && entry.previousAmount !== null && (
              <Pressable accessibilityRole="button" accessibilityLabel={`Undo last amount, ${label}, ${shortDate(date)}`}
                accessibilityState={{ disabled: storage.phase !== 'ready' }} disabled={storage.phase !== 'ready'}
                onPress={() => change('undo')} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
                <Text style={[styles.link, { color: storage.phase === 'ready' ? colors.text : colors.muted }]}>Undo</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }

  function renderCheckIn(day: Day, habit: Habit, checkIns: CheckIns) {
    if (habit.quantity) return renderQuantity(day, habit, checkIns);
    const { date } = day;
    const status = checkInStatus(checkIns, date, habit, today);
    const unavailable = status === 'Later' || status === 'Rest';
    const disabled = unavailable || storage.phase !== 'ready';
    const done = status === 'Done';
    const open = status === 'Open';
    const markSize = Math.max(23, 20 * fontScale);
    const label = [habit.label, shortDate(date), status].join(', ');
    const content = <>
      <View style={[styles.mark, {
        width: markSize, height: markSize, borderRadius: markSize / 2,
        borderWidth: open ? 1 : 0, borderColor: colors.muted,
        backgroundColor: done ? colors.text : undefined,
      }]}>
        <Text style={[styles.checkMark, { color: done ? colors.background : unavailable ? colors.muted : colors.text }]}>
          {marks[status]}
        </Text>
      </View>
      {showDayList && <Text style={[styles.habitItem, { color: colors.text }]}>{history ? status : habit.label}</Text>}
    </>;

    if (habit.archived) {
      return <View key={habit.id} accessible accessibilityLabel={label} style={styles.listCheckIn}>{content}</View>;
    }

    return (
      <Pressable key={habit.id} accessibilityRole="checkbox" disabled={disabled}
        accessibilityLabel={label}
        accessibilityState={{ checked: done, disabled }}
        onPress={() => void session.toggle(date, habit, new Date())}
        style={({ pressed }) => [
          showDayList ? styles.listCheckIn : styles.gridCheckIn,
          pressed && styles.pressed,
        ]}>
        {content}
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
          style={({ pressed }) => [
            styles.action, todayOnly && styles.primaryAction,
            todayOnly && { backgroundColor: disabled ? colors.border : colors.text }, pressed && styles.pressed,
          ]}>
          <Text style={[
            todayOnly ? styles.primaryLabel : styles.link,
            { color: disabled ? colors.muted : todayOnly ? colors.background : colors.text },
          ]}>{label}</Text>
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
        {showLifting && <LiftingPlans sessions={sessions} colors={colors} renderCompletion={action} />}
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
      <View style={styles.weekBar}>
        <Text accessibilityLabel={`${shortDate(firstDay)} to ${shortDate(lastDay)}`}
          style={[styles.weekRange, { color: colors.text }]}>{weekDate(firstDay)} – {weekDate(lastDay)}</Text>
        <View style={styles.weekNavigation}>
          {offset !== 0 && (
            <Pressable accessibilityRole="button" style={styles.action} onPress={() => setOffset(0)}>
              <Text style={[styles.link, { color: colors.text }]}>This week</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" accessibilityLabel="Previous week" style={[styles.action, styles.weekArrow]}
            onPress={() => setOffset((value) => value - 1)}>
            <Text style={[styles.arrow, { color: colors.text }]}>‹</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Next week" style={[styles.action, styles.weekArrow]}
            onPress={() => setOffset((value) => value + 1)}>
            <Text style={[styles.arrow, { color: colors.text }]}>›</Text>
          </Pressable>
        </View>
      </View>
      {showReview && !history ? renderReview(checkIns) : renderHabitChecks(checkIns)}
    </>;
  }

  function renderReview(checkIns: CheckIns) {
    return <>
      <Text accessibilityRole="header" style={[styles.reviewHeading, { color: colors.text }]}>Week review</Text>
      <View style={[styles.grid, { borderColor: colors.border }]}>
        {weekHabits.map((habit) => {
          const { completed, due } = summarizeHabitWeek(checkIns, weekDays, habit, today, storage.quantityEntries);
          const progress = due ? `${completed} / ${due}` : 'No days due';
          const spokenProgress = due ? `${completed} of ${due} due days completed` : progress;

          return (
            <Pressable key={habit.id} accessibilityRole="button"
              accessibilityLabel={`${habit.label} history, ${spokenProgress}`}
              onPress={() => openHistory(habit.id)}
              style={({ pressed }) => [styles.row, styles.reviewRow, styles.divider,
                { borderColor: colors.border }, pressed && styles.pressed]}>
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
      <View style={[styles.grid, { borderColor: colors.border }]}>
        {showDayList ? weekDays.map((day, index) => {
          const { date, isToday } = day;
          return (
            <View key={day.key} style={[styles.divider, {
              borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: isToday ? colors.currentDay : undefined,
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
              <Text style={[styles.columnHeading, { width: dayColumnWidth, color: colors.muted }]}>
                {offset === 0 ? 'This week' : offset === -1 ? 'Last week' : 'Day'}
              </Text>
              {weekHabits.map(historyButton)}
            </View>
            {weekDays.map((day) => {
              const { date, isToday } = day;
              return (
                <View key={day.key} style={[styles.row, styles.divider, {
                  borderColor: colors.border,
                  backgroundColor: isToday ? colors.currentDay : undefined,
                }]}>
                  <Text accessibilityLabel={isToday ? 'Today, ' + date.toLocaleDateString(undefined, { weekday: 'long' }) : undefined}
                    style={[styles.day, { width: dayColumnWidth, color: colors.text, fontWeight: isToday ? '700' : '400' }]}>
                    {date.toLocaleDateString(undefined, { weekday: 'long' })}
                  </Text>
                  {weekHabits.map((habit) => renderCheckIn(day, habit, checkIns))}
                </View>
              );
            })}
          </>
        )}
      </View>
      {!history && <Text style={[styles.legend, { color: colors.muted }]}>× Missed   ○ Open   · Later   — Rest</Text>}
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
  const managementWrite = (storage.phase === 'saving' || storage.phase === 'saveError')
    && (storage.pending.kind === 'habit' || storage.pending.kind === 'lifecycle')
    ? storage : null;

  return <>
    <ScrollView
      key={history?.id ?? 'habits'}
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}>
      <Text accessibilityLabel={today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        style={[styles.date, { color: colors.muted }]}>
        {monthDay(today)}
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
              <Text style={[styles.titleLink, { color: colors.text }]}>{showReview ? 'Back' : 'Review'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Month overview"
              onPress={() => setShowMonth(true)}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text style={[styles.titleLink, { color: colors.text }]}>Month</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Manage habits" disabled={storage.phase !== 'ready'}
              onPress={() => setManagement({ kind: 'list' })}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Text style={[styles.titleLink, { color: storage.phase === 'ready' ? colors.text : colors.muted }]}>Manage</Text>
            </Pressable>
          </View>
        )}
      </View>
      {!managementWrite && messages[storage.phase] && (
        <Text accessibilityLiveRegion="polite" style={[styles.week, { color: colors.text }]}>
          {messages[storage.phase]}
        </Text>
      )}
      {quantityError && <Text accessibilityRole="alert" style={[styles.week, { color: colors.text }]}>{quantityError}</Text>}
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
    {showMonth && storage.checkIns && (
      <HabitMonthOverview colors={colors} habits={habits} checkIns={storage.checkIns} today={today}
        quantityEntries={storage.quantityEntries}
        onClose={() => setShowMonth(false)} />
    )}
    {showReminders && (
      <HabitReminders colors={colors} onClose={() => {
        setShowReminders(false);
        setManagement({ kind: 'list' });
      }} />
    )}
    {management && storage.checkIns && (
      <HabitManagement colors={colors} habits={habits} checkIns={storage.checkIns} panel={management} today={today}
        quantityEntries={storage.quantityEntries}
        phase={managementWrite?.phase ?? 'ready'} lifecyclePending={managementWrite?.pending.kind === 'lifecycle'}
        onBack={closeManagement} onHistory={(id) => openHistory(id, true)}
        onEdit={(habitId) => openHabitManagement(habitId, false)}
        onReminders={() => {
          setManagement(null);
          setShowReminders(true);
          void localHabitReminders.refresh();
        }}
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
    paddingHorizontal: horizontalPadding,
    paddingBottom: 28,
    paddingTop: 16,
  },
  date: { fontSize: 13, textAlign: 'center' },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, marginTop: 8 },
  titleActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  title: { fontSize: 34, fontWeight: '700', flexShrink: 1 },
  titleLink: { fontSize: 15, fontWeight: '600' },
  week: { fontSize: 16, marginTop: 8 },
  weekBar: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, columnGap: 8 },
  weekRange: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  weekNavigation: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', maxWidth: '100%' },
  weekArrow: { alignItems: 'center' },
  arrow: { fontSize: 26 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8, marginBottom: 8 },
  action: { minHeight: 44, minWidth: 44, maxWidth: '100%', justifyContent: 'center' },
  link: { fontSize: 15, textDecorationLine: 'underline' },
  pressed: { opacity: 0.65 },
  grid: { borderBottomWidth: StyleSheet.hairlineWidth },
  row: { minHeight: 50, flexDirection: 'row', alignItems: 'center', paddingVertical: 3 },
  reviewHeading: { fontSize: 18, fontWeight: '700', marginBottom: 8 },
  reviewRow: { flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 },
  reviewProgress: { fontWeight: '700' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  day: { fontSize: 14, paddingHorizontal: 4 },
  columnHeading: { fontSize: 12, paddingHorizontal: 4 },
  column: { fontSize: 12, textAlign: 'center' },
  dayHeading: { fontSize: 16, fontWeight: '700', paddingHorizontal: 16, paddingTop: 14 },
  gridCheckIn: { flex: 1, minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  listCheckIn: { minHeight: 44, flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  mark: { alignItems: 'center', justifyContent: 'center' },
  checkMark: { fontSize: 16, textAlign: 'center', fontWeight: '700' },
  habitItem: { fontSize: 16, flexShrink: 1 },
  quantityRow: { flexWrap: 'wrap', justifyContent: 'space-between' },
  quantityLabel: { flexShrink: 1 },
  quantityActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  legend: { fontSize: 13, textAlign: 'center', marginTop: 14, marginBottom: 6 },
  lifting: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 16 },
  liftingRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, paddingVertical: 8 },
  liftingTitle: { fontSize: 16, fontWeight: '700' },
  primaryAction: { borderRadius: 24, paddingHorizontal: 18, paddingVertical: 7 },
  primaryLabel: { fontSize: 15, fontWeight: '700' },
});
