import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from 'react-native';

import { parseLocalDate } from '../../dates/local-date';
import { actionFeedback, controls, layout, typography } from '../../theme/foundations';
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

const horizontalPadding = layout.pageInset;
const millisecondsPerDay = 24 * 60 * 60 * 1000;
const unavailableQuantityDate = 'This date is unavailable in the current time zone.';
type Day = ReturnType<typeof weekFor>[number];
const checkInLegend = ['Done', 'Missed', 'Open', 'Later', 'Rest'] as const;

function formatWeekRange(first: Date, last: Date, today: Date, month: 'short' | 'long') {
  const monthName = (date: Date) => date.toLocaleDateString('en-GB', { month });
  const currentYear = today.getFullYear();
  const firstYear = first.getFullYear();
  const lastYear = last.getFullYear();
  if (firstYear === lastYear && first.getMonth() === last.getMonth()) {
    return `${first.getDate()}–${last.getDate()} ${monthName(last)}${lastYear === currentYear ? '' : ` ${lastYear}`}`;
  }
  const historicalYearBoundary = firstYear !== lastYear && firstYear !== currentYear && lastYear !== currentYear;
  return `${first.getDate()} ${monthName(first)}${historicalYearBoundary ? ` ${firstYear}` : ''} – `
    + `${last.getDate()} ${monthName(last)}${historicalYearBoundary || (firstYear === lastYear && lastYear !== currentYear) ? ` ${lastYear}` : ''}`;
}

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
  const [dayIndex, setDayIndex] = useState<number | null>(null);
  const [historySelection, setHistorySelection] = useState<{ id: string; fromManage: 'list' | 'archive-list' | null } | null>(null);
  const [management, setManagement] = useState<ManagementPanel | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [showMonth, setShowMonth] = useState(false);
  const [showReminders, setShowReminders] = useState(false);
  const [quantitySelection, setQuantitySelection] = useState<{ dayKey: string; habitId: string } | null>(null);
  const [quantityError, setQuantityError] = useState<string>();
  const [openedReviewRequest, setOpenedReviewRequest] = useState<WeekReviewRequest | null>(null);
  if (reviewRequest && reviewRequest !== openedReviewRequest) {
    setOpenedReviewRequest(reviewRequest);
    setHistorySelection(null);
    if (management && !('habitId' in management)) setManagement(null);
    setShowMonth(false);
    setShowReminders(false);
    setQuantitySelection(null);
    setShowReview(true);
  }
  useEffect(() => {
    reviewRequest?.onOpened();
  }, [reviewRequest]);
  const [showLifting, setShowLifting] = useState(false);
  useSyncEdit('habits', Boolean(management && 'habitId' in management) || showReminders
    || storage.phase === 'saving' || storage.phase === 'saveError');
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const today = useToday();
  const weekDays = weekFor(today, offset);
  const habits = storage.habits ?? [];
  const history = habits.find(({ id }) => id === historySelection?.id);
  const quantityHabit = habits.find(({ id, archived, quantity }) => id === quantitySelection?.habitId && !archived && quantity);
  const weekHabits = activeHabitsForWeek(habits, weekDays);
  const dayColumnWidth = Math.ceil(70 * fontScale);
  const weekWidth = Math.min(width, 640) - 2 * horizontalPadding;
  const habitColumnWidth = (weekWidth - dayColumnWidth) / Math.max(1, weekHabits.length);
  const showDayList = fontScale >= 1.3 || habitColumnWidth < Math.ceil(52 * fontScale);
  const selectedDayIndex = dayIndex ?? (today.getDay() + 6) % 7;
  const selectedDay = weekDays[selectedDayIndex];
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const firstDay = weekDays[0].date;
  const lastDay = weekDays[6].date;
  const weekLabel = `${shortDate(firstDay)} to ${shortDate(lastDay)}`;
  const todayLabel = today.toLocaleDateString('en-GB', { weekday: 'long' }) + ', '
    + today.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

  function moveDay(direction: number) {
    const next = selectedDayIndex + direction;
    if (next < 0 || next > 6) setOffset((value) => value + direction);
    setDayIndex((next + 7) % 7);
  }

  function returnToCurrentWeek() {
    setOffset(0);
    setDayIndex(null);
  }

  function openHistory(id: string, fromManage: 'list' | 'archive-list' | null = null) {
    setManagement(null);
    setHistorySelection({ id, fromManage });
  }

  const closeHistory = useCallback(() => {
    if (historySelection?.fromManage) setManagement({ kind: historySelection.fromManage });
    setHistorySelection(null);
  }, [historySelection]);

  const closeQuantity = useCallback(() => {
    if (!quantitySelection) return;
    // Compare calendar Mondays in UTC to account for weeks that contain a clock change.
    const viewedDay = new Date(quantitySelection.dayKey);
    const index = (viewedDay.getUTCDay() + 6) % 7;
    const viewedMonday = viewedDay.getTime() - index * millisecondsPerDay;
    const currentMonday = Date.parse(weekFor(today, 0)[0].key);
    setOffset(Math.round((viewedMonday - currentMonday) / (7 * millisecondsPerDay)));
    setDayIndex(quantitySelection.dayKey === localDateKey(today) ? null : index);
    setQuantityError(undefined);
    setQuantitySelection(null);
  }, [quantitySelection, today]);

  if (quantitySelection && storage.habits && !quantityHabit) closeQuantity();

  const closeManagement = useCallback(() => {
    if (session.getSnapshot().phase !== 'ready') return;
    switch (management?.kind) {
      case 'delete': setManagement({ ...management, kind: 'archived' }); break;
      case 'archived': setManagement(management.fromHistory ? null : { kind: 'archive-list' }); break;
      case 'editor': setManagement(management.fromHistory ? null : { kind: 'list' }); break;
      case 'archive-list': setManagement({ kind: 'list' }); break;
      default: setManagement(null);
    }
  }, [management, session]);

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android' || (management && 'habitId' in management)) return;
    const closeDetail = management ? closeManagement : history ? closeHistory
      : quantityHabit ? closeQuantity : showReview ? () => setShowReview(false) : undefined;
    if (!closeDetail) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      closeDetail();
      return true;
    });
    return () => listener.remove();
  }, [closeHistory, closeManagement, closeQuantity, history, management, quantityHabit, showReview]));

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
      returnToCurrentWeek();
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

  function historyButton(habit: Habit, grid = true) {
    return (
      <Pressable key={`history-${habit.id}`} accessibilityRole="button" accessibilityLabel={habit.label + ' history'}
        onPress={() => openHistory(habit.id)}
        style={({ pressed }) => [grid ? styles.gridCheckIn : styles.action, !grid && styles.dayHistory, pressed && styles.pressed]}>
        <Text style={[grid ? styles.column : styles.largeHabit, styles.historyLink, { color: colors.text }]}>{habit.label}</Text>
      </Pressable>
    );
  }

  function renderQuantity(day: Pick<Day, 'date' | 'key'>, habit: Habit, checkIns: CheckIns, layout: 'grid' | 'day' | 'history' | 'detail') {
    const { date, key } = day;
    const { id, label, quantity } = habit;
    if (!quantity) return null;
    const entry = storage.quantityEntries?.get(key)?.get(id);
    const status = checkInStatus(checkIns, date, habit, today, storage.quantityEntries);
    const recorded = entry?.amount ?? 0;
    const target = habitScheduleFor(habit, key)?.target;
    const progress = status === 'Rest' && recorded === 0 ? undefined
      : formatQuantityProgress(status === 'Later' ? 0 : recorded, target, quantity.unit);
    const statusLabel = status === 'Later' ? 'Upcoming' : status;
    const progressLabel = [label, shortDate(date), progress, statusLabel].filter(Boolean).join(', ');

    if (layout === 'grid') {
      const amount = formatQuantityAmount(recorded);
      const ratio = target === undefined ? amount : `${amount}/${formatQuantityAmount(target)}`;
      const showMark = status === 'Later' || !progress;
      // Reserve room for scaled digits and use a bar when the exact value needs the detail view.
      const digits = ratio.replace(/[./]/g, '').length;
      const showRatio = (digits * 8 + (ratio.length - digits) * 4) * fontScale + 4 <= habitColumnWidth;
      return (
        <Pressable key={id} accessibilityRole="button" accessibilityLabel={progressLabel}
          accessibilityHint="Opens quantity details"
          onPress={() => setQuantitySelection({ dayKey: key, habitId: id })}
          style={({ pressed }) => [styles.gridCheckIn, pressed && styles.pressed]}>
          {showMark ? statusMark(status) : showRatio || target === undefined ? (
            <Text numberOfLines={1} style={[styles.quantityRatio, { color: recorded ? colors.text : colors.muted }]}>
              {showRatio ? ratio : statusLabel}
            </Text>
          ) : (
            <View style={[styles.quantityBar, { borderColor: colors.muted }]}>
              <View style={{ width: `${Math.min(100, (recorded / target) * 100)}%`, backgroundColor: colors.text }} />
            </View>
          )}
        </Pressable>
      );
    }

    const editable = status !== 'Rest' && status !== 'Later' && !habit.archived;
    const available = isQuantityAmount(recorded + quantity.increment);
    const increment = `${formatQuantityAmount(quantity.increment)} ${quantity.unit}`;

    function change(action: 'add' | 'undo') {
      const actionDate = layout === 'detail' ? parseLocalDate(key) : date;
      if (!actionDate) {
        setQuantityError(unavailableQuantityDate);
        return;
      }
      setQuantityError(undefined);
      void session.changeQuantity(actionDate, id, action, new Date()).then(({ error }) => setQuantityError(error));
    }

    return (
      <View key={id} style={[styles.listCheckIn, layout === 'history' && styles.historyQuantityInset, styles.quantityRow]}>
        <View accessible accessibilityLabel={progressLabel}
          style={styles.quantityLabel}>
          {layout === 'history' && <Text style={[styles.habitItem, { color: colors.text }]}>{label}</Text>}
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

  function statusMark(status: ReturnType<typeof checkInStatus>, testID?: string) {
    const done = status === 'Done';
    const open = status === 'Open';
    const markSize = 24;
    return (
      <View testID={testID} style={[styles.mark, {
        width: markSize, height: markSize, borderRadius: markSize / 2,
        borderWidth: open ? 2 : status === 'Later' ? 1 : 0,
        borderStyle: status === 'Later' ? 'dotted' : 'solid',
        borderColor: open ? colors.text : colors.muted,
        backgroundColor: done ? colors.text : undefined,
      }]}>
        {done && <View style={[styles.tick, { borderColor: colors.background }]} />}
        {status === 'Missed' && <Text allowFontScaling={false} style={[styles.checkMark, { color: colors.muted }]}>×</Text>}
        {status === 'Rest' && <View style={[styles.restDash, { backgroundColor: colors.muted }]} />}
      </View>
    );
  }

  function renderCheckIn(day: Day, habit: Habit, checkIns: CheckIns, layout: 'grid' | 'day' | 'history') {
    if (habit.quantity) return renderQuantity(day, habit, checkIns, layout);
    const { date } = day;
    const status = checkInStatus(checkIns, date, habit, today);
    const unavailable = status === 'Later' || status === 'Rest';
    const disabled = unavailable || storage.phase !== 'ready';
    const done = status === 'Done';
    const label = [habit.label, shortDate(date), status].join(', ');
    const rowStyle = layout === 'grid' ? styles.gridCheckIn
      : layout === 'day' ? [styles.statusRow, styles.dayStatus]
      : [styles.statusRow, styles.historyRow, styles.divider, { borderColor: colors.border }];
    const content = <>
      {layout !== 'grid' && <>
        {layout === 'history' && <Text style={[styles.statusName, { color: colors.text }]}>
          {date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}
        </Text>}
        <Text style={[styles.statusText, layout === 'history' && styles.historyStatus,
          { color: layout === 'history' ? colors.muted : colors.text }]}>{status}</Text>
      </>}
      {statusMark(status, `habit-mark-${status.toLowerCase()}`)}
    </>;

    if (habit.archived) {
      return <View key={habit.id} accessible accessibilityLabel={label} style={rowStyle}>{content}</View>;
    }

    return (
      <Pressable key={habit.id} accessibilityRole="checkbox" disabled={disabled}
        accessibilityLabel={label}
        accessibilityState={{ checked: done, disabled }}
        onPress={() => void session.toggle(date, habit, new Date())}
        style={({ pressed }) => [
          rowStyle,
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
            styles.action, todayOnly && styles.liftAction,
            todayOnly && !done && [styles.primaryAction, { backgroundColor: disabled ? colors.border : colors.text }],
            pressed && styles.pressed,
          ]}>
          <Text style={[
            todayOnly ? styles.primaryLabel : styles.link,
            { color: disabled ? colors.muted : todayOnly && !done ? colors.background : colors.text },
          ]}>{todayOnly ? done ? 'Undo lift' : 'Log lift' : label}</Text>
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
            <Text style={[styles.liftingTitle, { color: colors.text }]}>{showLifting ? 'Lifting ⌄' : 'Lifting'}</Text>
            <Text style={[styles.progress, { color: colors.muted }]}>{completed} of {weeklyLiftingGoal} this week</Text>
          </Pressable>
          {currentSession && action(currentSession, true)}
        </View>
        {!showLifting && <Text style={[styles.progress, { color: colors.muted }]}>Tap Lifting to plan or move a session.</Text>}
        {showLifting && <LiftingPlans sessions={sessions} colors={colors} renderCompletion={action} />}
      </View>
    );
  }

  function monthButton() {
    return <Pressable accessibilityRole="button" accessibilityLabel="Month overview"
      onPress={() => setShowMonth(true)} style={({ pressed }) => [styles.action, pressed && controls.pressed]}>
      <Text style={[styles.titleLink, { color: colors.text }]}>Month</Text>
    </Pressable>;
  }

  function weekRange(compact: boolean, header = true) {
    return <Text accessibilityRole={header ? 'header' : undefined} accessibilityLabel={weekLabel}
      style={[header ? styles.weekRange : styles.detailRange, header && fontScale >= 1.3 && styles.largeWeekRange, { color: colors.text }]}>
      {formatWeekRange(firstDay, lastDay, today, compact ? 'short' : 'long')}
    </Text>;
  }

  function arrow(direction: -1 | 1, unit: 'week' | 'day') {
    return <Pressable accessibilityRole="button" accessibilityLabel={`${direction < 0 ? 'Previous' : 'Next'} ${unit}`}
      style={({ pressed }) => [styles.action, styles.weekArrow, pressed && controls.pressed]} onPress={() => {
        if (unit === 'day') moveDay(direction);
        else setOffset((value) => value + direction);
      }}>
      <Text style={[styles.arrow, { color: colors.text }]}>{direction < 0 ? '‹' : '›'}</Text>
    </Pressable>;
  }

  function weekNavigation() {
    return <View style={[styles.weekNavigation, { backgroundColor: colors.currentDay }]}>
      {arrow(-1, 'week')}{arrow(1, 'week')}
    </View>;
  }

  function openReviewButton(label: string) {
    return <Pressable accessibilityRole="button" accessibilityLabel="Review week"
      onPress={() => setShowReview(true)} style={({ pressed }) => [styles.action, styles.centeredAction, pressed && controls.pressed]}>
      <Text style={[styles.titleLink, styles.sectionAction, { color: colors.text }]}>{label}</Text>
    </Pressable>;
  }

  function manageButton(full: boolean) {
    return <Pressable accessibilityRole="button" accessibilityLabel="Manage habits" disabled={storage.phase !== 'ready'}
      onPress={() => setManagement({ kind: 'list' })} style={({ pressed }) => [styles.action, full && styles.centeredAction, pressed && controls.pressed]}>
      <Text style={[styles.titleLink, full && styles.sectionAction,
        { color: storage.phase === 'ready' ? colors.text : colors.muted }]}>{full ? 'Manage habits' : 'Manage'}</Text>
    </Pressable>;
  }

  function renderReview(checkIns: CheckIns) {
    const summaries = weekHabits.map((habit) => ({
      habit, ...summarizeHabitWeek(checkIns, weekDays, habit, today, storage.quantityEntries),
    }));
    const total = summaries.reduce((sum, { completed, due }) => ({
      completed: sum.completed + completed, due: sum.due + due,
    }), { completed: 0, due: 0 });
    const lifting = liftingWeek(checkIns, weekDays);

    return <>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Weekly review</Text>
      {weekRange(false, false)}
      <Text style={[styles.reviewTotal, { color: colors.text }]}>
        {total.due > 0 ? `${total.completed} of ${total.due} done so far` : 'No days due'}
      </Text>
      {summaries.map(({ habit, completed, due }) => (
        <Pressable key={habit.id} accessibilityRole="button"
          accessibilityLabel={`${habit.label} history, ${due ? `${completed} of ${due} due days completed` : 'No days due'}`}
          onPress={() => openHistory(habit.id)}
          style={({ pressed }) => [styles.reviewRow, styles.divider, { borderColor: colors.border }, pressed && styles.pressed]}>
          <Text style={[styles.reviewName, { color: colors.text }]}>{habit.label}</Text>
          <Text style={[styles.reviewProgress, { color: colors.text }]}>{due ? `${completed} / ${due}` : 'No days due'}</Text>
        </Pressable>
      ))}
      <View style={[styles.reviewRow, styles.reviewLifting, styles.divider, { borderColor: colors.border }]}>
        <Text style={[styles.reviewName, { color: colors.text }]}>Lifting</Text>
        <Text style={[styles.habitItem, { color: colors.text }]}>{lifting.completed} of {weeklyLiftingGoal} this week</Text>
      </View>
      {monthButton()}
    </>;
  }

  function renderHistory(checkIns: CheckIns, habit: Habit) {
    return <>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{habit.label}</Text>
      <View style={styles.detailWeekBar}>{weekRange(false, false)}{weekNavigation()}</View>
      {habit.archived && <Text style={[styles.week, { color: colors.muted }]}>Archived · Read-only history</Text>}
      {weekDays.map((day) => habit.quantity ? (
        <View key={day.key} style={[styles.divider, { borderColor: colors.border }]}>
          <Text style={[styles.quantityDate, { color: colors.text }]}>
            {day.date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
          </Text>
          {renderQuantity(day, habit, checkIns, 'history')}
        </View>
      ) : <View key={day.key}>{renderCheckIn(day, habit, checkIns, 'history')}</View>)}
      {manageButton(true)}
      <Pressable accessibilityRole="button" style={({ pressed }) => [styles.action, styles.centeredAction, pressed && controls.pressed]} disabled={storage.phase !== 'ready'}
        onPress={() => openHabitManagement(habit.id, true)}>
        <Text style={[styles.titleLink, { color: storage.phase === 'ready' ? colors.text : colors.muted }]}>
          {habit.archived ? 'Restore or delete' : 'Edit habit'}
        </Text>
      </Pressable>
    </>;
  }

  function renderQuantityDetail(key: string, habit: Habit, checkIns: CheckIns) {
    const date = parseLocalDate(key);
    return <>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{habit.label}</Text>
      <Text style={[styles.detailRange, { color: colors.text }]}>
        {date ? date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : key}
      </Text>
      {date ? renderQuantity({ date, key }, habit, checkIns, 'detail') : !quantityError && (
        <Text accessibilityRole="alert" style={[styles.week, { color: colors.text }]}>{unavailableQuantityDate}</Text>
      )}
    </>;
  }

  function historyHint() {
    return <Text style={[styles.historyHint, { color: colors.muted }]}>Habit names open history.</Text>;
  }

  function renderDay(checkIns: CheckIns) {
    return <>
      <View style={styles.dayWeekBar}>{weekRange(false)}</View>
      <View style={styles.dayNavigation}>
        {arrow(-1, 'day')}
        <Text accessibilityRole="header" accessibilityLabel={(selectedDay.isToday ? 'Today, ' : '')
          + selectedDay.date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
          style={[styles.selectedDay, { color: colors.text }]}>
          {selectedDay.date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
          {selectedDay.isToday ? ' · Today' : ''}
        </Text>
        {arrow(1, 'day')}
      </View>
      {historyHint()}
      {weekHabits.map((habit) => (
        <View key={habit.id} style={[styles.dayHabitRow, !habit.quantity && styles.dayCheckboxRow, styles.divider, { borderColor: colors.border }]}>
          {historyButton(habit, false)}
          {renderCheckIn(selectedDay, habit, checkIns, 'day')}
        </View>
      ))}
      {openReviewButton('Weekly review')}
      {manageButton(true)}
    </>;
  }

  function renderGrid(checkIns: CheckIns) {
    return <>
      <View style={styles.weekBar}>{weekRange(true)}{weekNavigation()}</View>
      {historyHint()}
      <View style={styles.columnRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Review week"
          onPress={() => setShowReview(true)} style={({ pressed }) => [styles.action, { width: dayColumnWidth }, pressed && controls.pressed]}>
          <Text style={[styles.column, { color: colors.text }]}>Review</Text>
        </Pressable>
        {weekHabits.map((habit) => historyButton(habit))}
      </View>
      {weekDays.map((day, index) => {
        const { date, isToday } = day;
        return (
          <View key={day.key} style={[styles.row, index > 0 && styles.divider, isToday && styles.todayRow, {
            borderColor: colors.border,
            backgroundColor: isToday ? colors.currentDay : undefined,
          }]}>
            <View accessible accessibilityLabel={(isToday ? 'Today, ' : '') + shortDate(date)}
              style={[styles.day, { width: dayColumnWidth }]}>
              <Text style={{ color: isToday ? colors.text : colors.muted, fontWeight: isToday ? '600' : '400' }}>
                {date.toLocaleDateString('en-GB', { weekday: 'short' })}
              </Text>
              <View style={[styles.dateBadge, isToday && { backgroundColor: colors.text }]}>
                <Text style={{ color: isToday ? colors.background : colors.text, fontWeight: '600' }}>{date.getDate()}</Text>
              </View>
            </View>
            {weekHabits.map((habit) => renderCheckIn(day, habit, checkIns, 'grid'))}
          </View>
        );
      })}
      {weekHabits.some(({ quantity }) => !quantity) && (
        <View style={styles.legend}>
          {checkInLegend.map((status) => (
            <View key={status} accessible accessibilityLabel={status} style={styles.legendItem}>
              {statusMark(status)}
              <Text style={[styles.legendLabel, { color: colors.muted }]}>{status}</Text>
            </View>
          ))}
        </View>
      )}
    </>;
  }

  function renderEmpty() {
    return <>
      {offset === 0 ? (
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Habits</Text>
      ) : <View style={styles.weekBar}>{weekRange(!showDayList)}</View>}
      <View style={styles.empty}>
        <Text accessibilityRole="header" style={[styles.emptyTitle, { color: colors.text }]}>
          {offset === 0 ? 'No habits yet' : 'No habits this week'}
        </Text>
        {offset === 0 && <>
          <Text style={[styles.emptyCopy, { color: colors.muted }]}>Choose a habit and the days you’ll do it.</Text>
          <Pressable accessibilityRole="button" disabled={storage.phase !== 'ready'}
            style={({ pressed }) => [styles.action, styles.primaryAction, styles.emptyAction, { backgroundColor: colors.text }, actionFeedback(pressed, storage.phase !== 'ready')]}
            onPress={() => openHabitManagement(null, false)}>
            <Text style={[styles.primaryLabel, { color: colors.background }]}>Add your first habit</Text>
          </Pressable>
        </>}
      </View>
      <View style={styles.emptyNavigation}>
        {openReviewButton('Weekly review')}
        {weekNavigation()}
      </View>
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
  const detail = Boolean(history || quantityHabit) || showReview;
  const empty = weekHabits.length === 0;
  const backLabel = quantityHabit ? 'Back to week' : !history ? 'Back to habits'
    : historySelection?.fromManage ? 'Back to manage' : showReview ? 'Back to week review' : 'All habits';

  const managementView = management && storage.checkIns && (
    <HabitManagement colors={colors} habits={habits} checkIns={storage.checkIns} panel={management} today={today}
      quantityEntries={storage.quantityEntries}
      phase={managementWrite?.phase ?? 'ready'} lifecyclePending={managementWrite?.pending.kind === 'lifecycle'}
      onBack={closeManagement} onHistory={(id) => openHistory(id, management.kind === 'archive-list' ? 'archive-list' : 'list')}
      onEdit={(habitId) => openHabitManagement(habitId, false)}
      onArchived={() => setManagement({ kind: 'archive-list' })}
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
  );
  if (management?.kind === 'list' || management?.kind === 'archive-list') return managementView;

  return <>
    <ScrollView
      key={history?.id ?? (quantityHabit && quantitySelection ? `${quantityHabit.id}:${quantitySelection.dayKey}` : showReview ? 'review' : 'habits')}
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}>
      <View style={styles.masthead}>
        {detail && (
          <Pressable accessibilityRole="button" accessibilityLabel={backLabel}
            onPress={history ? closeHistory : quantityHabit ? closeQuantity : () => setShowReview(false)}
            style={({ pressed }) => [styles.action, styles.backAction, pressed && controls.pressed]}>
            <Text style={[styles.titleLink, { color: colors.text }]}>‹ Back</Text>
          </Pressable>
        )}
        <Text style={[styles.date, { color: colors.muted }]}>{todayLabel}</Text>
        {!detail && (!showDayList || empty) && storage.checkIns && manageButton(false)}
      </View>
      {!managementWrite && messages[storage.phase] && (
        <Text accessibilityLiveRegion="polite" style={[styles.week, { color: colors.text }]}>
          {messages[storage.phase]}
        </Text>
      )}
      {quantityError && <Text accessibilityRole="alert" style={[styles.week, { color: colors.text }]}>{quantityError}</Text>}
      {!managementWrite && (storage.phase === 'loadError' || storage.phase === 'saveError') && (
        <Pressable accessibilityRole="button" style={({ pressed }) => [styles.action, pressed && controls.pressed]} onPress={() => void retry()}>
          <Text style={[styles.link, { color: colors.text }]}>
            {storage.phase === 'loadError' ? 'Retry loading' : 'Retry save'}
          </Text>
        </Pressable>
      )}
      {storage.checkIns && (history ? renderHistory(storage.checkIns, history)
        : quantityHabit && quantitySelection ? renderQuantityDetail(quantitySelection.dayKey, quantityHabit, storage.checkIns)
        : showReview ? renderReview(storage.checkIns) : (
        <>
          {empty ? renderEmpty() : showDayList ? renderDay(storage.checkIns) : renderGrid(storage.checkIns)}
          {(offset !== 0 || (showDayList && dayIndex !== null && !selectedDay.isToday)) && (
            <Pressable accessibilityRole="button" style={({ pressed }) => [styles.action, styles.centeredAction, pressed && controls.pressed]} onPress={returnToCurrentWeek}>
              <Text style={[styles.titleLink, { color: colors.text }]}>{offset === 0 ? 'Return to today' : 'Return to this week'}</Text>
            </Pressable>
          )}
          {renderLifting()}
          {monthButton()}
        </>
      ))}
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
    {managementView}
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
    paddingTop: 2,
  },
  masthead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 44 },
  date: { fontSize: 15, flexShrink: 1 },
  title: { ...typography.title, marginTop: 16 },
  titleLink: { fontSize: 15, fontWeight: '600' },
  week: { fontSize: 16, marginTop: 8 },
  weekBar: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, marginBottom: 9, columnGap: 8 },
  weekRange: { fontSize: 28, fontWeight: '700', letterSpacing: -0.6, flexShrink: 1 },
  largeWeekRange: { fontSize: 19 },
  detailRange: { fontSize: 18, fontWeight: '500', marginTop: 32, marginBottom: 18, flexShrink: 1 },
  detailWeekBar: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', columnGap: 8, paddingBottom: 4 },
  dayWeekBar: { marginTop: 16 },
  dayNavigation: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 72, columnGap: 4 },
  selectedDay: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  weekNavigation: { borderRadius: 24, padding: 2, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', maxWidth: '100%' },
  weekArrow: { alignItems: 'center' },
  arrow: { fontSize: 26, fontWeight: '700' },
  action: { ...controls.target, maxWidth: '100%' },
  backAction: { paddingHorizontal: 8 },
  centeredAction: { alignItems: 'center', paddingVertical: 12 },
  sectionAction: { fontSize: 17 },
  link: { fontSize: 15, textDecorationLine: 'underline' },
  pressed: controls.pressed,
  columnRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  todayRow: { borderRadius: 16, marginHorizontal: -8, paddingHorizontal: 8 },
  row: { minHeight: 51, flexDirection: 'row', alignItems: 'center', paddingVertical: 3 },
  reviewTotal: { fontSize: 30, fontWeight: '700', marginTop: 22, marginBottom: 24 },
  reviewRow: { minHeight: 65, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, paddingVertical: 8 },
  reviewLifting: { justifyContent: 'flex-start', columnGap: 20 },
  reviewName: { fontSize: 18, flexShrink: 1 },
  reviewProgress: { fontSize: 18, fontWeight: '700', flexShrink: 1 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  day: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  dateBadge: { minWidth: 29, minHeight: 29, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  column: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  historyLink: { textDecorationLine: 'underline' },
  historyHint: { fontSize: 13, marginBottom: 2 },
  gridCheckIn: { flex: 1, minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  statusRow: { flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingVertical: 10 },
  historyRow: { minHeight: 59, paddingRight: 20 },
  dayHabitRow: { paddingVertical: 6 },
  dayCheckboxRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 62, columnGap: 12 },
  dayHistory: { flexShrink: 1, alignItems: 'flex-start' },
  dayStatus: { ...controls.target, maxWidth: '52%', justifyContent: 'flex-end' },
  statusName: { flex: 1, fontSize: 16, fontWeight: '500' },
  statusText: { flexShrink: 1, fontSize: 15 },
  historyStatus: { flex: 1 },
  largeHabit: { fontSize: 16, fontWeight: '700' },
  listCheckIn: { minHeight: 44, flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingVertical: 8 },
  historyQuantityInset: { paddingHorizontal: 16 },
  mark: { alignItems: 'center', justifyContent: 'center' },
  tick: { width: 10, height: 6, borderLeftWidth: 1.5, borderBottomWidth: 1.5, transform: [{ translateY: -1 }, { rotate: '-45deg' }] },
  restDash: { width: 10, height: 2 },
  checkMark: { fontSize: 16, textAlign: 'center', fontWeight: '700' },
  habitItem: { fontSize: 16, flexShrink: 1 },
  quantityRow: { flexWrap: 'wrap', justifyContent: 'space-between' },
  quantityDate: { fontSize: 16, fontWeight: '600', marginTop: 10, paddingHorizontal: 16 },
  quantityLabel: { flexShrink: 1 },
  quantityActions: { maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  quantityRatio: { maxWidth: '100%', fontSize: 13, fontVariant: ['tabular-nums'], textDecorationLine: 'underline' },
  quantityBar: { width: 38, height: 7, borderWidth: 1, borderRadius: 5, flexDirection: 'row', overflow: 'hidden' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4, marginTop: 14, marginBottom: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', columnGap: 2 },
  legendLabel: { fontSize: 12 },
  lifting: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 16 },
  liftingRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, paddingVertical: 12 },
  progress: { fontSize: 14, marginTop: 3 },
  liftingTitle: { fontSize: 18, fontWeight: '700' },
  liftAction: { minWidth: 110, alignItems: 'center' },
  primaryAction: { ...controls.primary, paddingHorizontal: 18, paddingVertical: 7 },
  primaryLabel: typography.primary,
  empty: { minHeight: 330, justifyContent: 'center', gap: 12, paddingHorizontal: 15 },
  emptyTitle: { fontSize: 25, fontWeight: '700', textAlign: 'center' },
  emptyCopy: { fontSize: 15, textAlign: 'center' },
  emptyAction: { marginTop: 18 },
  emptyNavigation: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
});
