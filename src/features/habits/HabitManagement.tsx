import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { controls, layout, typography } from '../../theme/foundations';
import { allWeekdays, type CheckIns, countHabitCheckIns, type Habit, habitScheduleFor, habitScheduleMask, localDateKey, weekFor } from './checkIns';
import { type HabitDraft, type HabitLifecycleChange, habitNameLimit } from './habitChanges';
import { formatQuantityAmount, parseQuantityAmount, quantityUnitLimit, type QuantityEntries } from './quantity';
import type { palettes } from '../../theme/palette';

type Colors = typeof palettes.ink;
export type ManagementPanel =
  | { kind: 'list' | 'archive-list' }
  | { kind: 'editor'; habitId: string | null; fromHistory: boolean }
  | { kind: 'archived' | 'delete'; habitId: string; fromHistory: boolean };

type Props = {
  colors: Colors;
  habits: readonly Habit[];
  checkIns: CheckIns;
  quantityEntries?: QuantityEntries;
  panel: ManagementPanel;
  today: Date;
  phase: 'ready' | 'saving' | 'saveError';
  lifecyclePending: boolean;
  onBack: () => void;
  onHistory: (id: string) => void;
  onEdit: (id: string | null) => void;
  onArchived: () => void;
  onReminders: () => void;
  onRequestDelete: () => void;
  onLifecycleChange: (change: HabitLifecycleChange) => Promise<string | undefined>;
  onRetryLifecycle: () => Promise<string | undefined>;
  onSave: (draft: HabitDraft) => Promise<string | undefined>;
  onRetry: () => Promise<string | undefined>;
};

export function HabitManagement({
  colors, habits, checkIns, quantityEntries, panel, today, phase, lifecyclePending, onBack, onHistory, onEdit, onArchived, onReminders,
  onRequestDelete, onLifecycleChange, onRetryLifecycle, onSave, onRetry,
}: Props) {
  const habit = 'habitId' in panel ? habits.find(({ id }) => id === panel.habitId) : undefined;
  const title = {
    list: 'Manage habits',
    'archive-list': 'Archived habits',
    editor: panel.kind === 'editor' && panel.habitId === null ? 'New habit' : 'Edit habit',
    archived: 'Archived habit',
    delete: 'Delete habit?',
  }[panel.kind];
  const backLabel = panel.kind === 'list' ? 'Done' : 'fromHistory' in panel && panel.fromHistory
    ? 'Back to history' : panel.kind === 'archived' ? 'Back to archived habits' : 'Back to manage';
  const locked = phase !== 'ready';
  const active = habits.filter(({ archived }) => !archived);
  const archived = habits.filter((item) => item.archived);
  const todayLabel = today.toLocaleDateString('en-GB', { weekday: 'long' }) + ', '
    + today.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

  function habitRow(item: Habit) {
    const { id, label, archived } = item;
    const action = archived ? 'Restore or delete' : 'Edit';
    const mask = habitScheduleMask(item, localDateKey(today));
    const repeat = mask === allWeekdays ? 'Every day' : weekFor(today, 0)
      .filter(({ date }) => Boolean(mask & (1 << date.getDay())))
      .map(({ date }) => date.toLocaleDateString('en-GB', { weekday: 'short' })).join(', ');
    return (
      <View key={id} style={[styles.row, styles.habitRow, styles.divider, { borderColor: colors.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={label + ' history'}
          style={[styles.target, styles.name]} onPress={() => onHistory(id)}>
          <Text style={[styles.habitName, { color: colors.text }]}>{label}</Text>
          {!archived && <Text style={[styles.caption, { color: colors.muted }]}>{repeat || 'No days scheduled yet'}</Text>}
        </Pressable>
        <Action label={action} accessibilityLabel={`${action} ${label}`} colors={colors} onPress={() => onEdit(id)} />
      </View>
    );
  }

  const header = <>
    <View style={[styles.row, styles.masthead]}>
      {panel.kind !== 'delete' && (
        <Action label="‹ Back" accessibilityLabel={backLabel} colors={colors} disabled={locked} onPress={onBack} />
      )}
      <Text style={[styles.caption, { color: colors.muted }]}>{todayLabel}</Text>
    </View>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
  </>;

  if (panel.kind === 'list' || panel.kind === 'archive-list') {
    return <ScrollView key={panel.kind} style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}>
      {header}
      {panel.kind === 'list' ? <>
        <View style={[styles.habitList, styles.endDivider, { borderColor: colors.border }]}>
          {active.map(habitRow)}
        </View>
        <Action primary label="Add habit" colors={colors} onPress={() => onEdit(null)} />
        <Action centered label="Archived habits" colors={colors} onPress={onArchived} />
        <Action centered label="Habit reminders" colors={colors} onPress={onReminders} />
      </> : <>
        <Text style={[styles.body, { color: colors.muted }]}>Past check-ins are saved.</Text>
        {archived.length > 0 ? <View>{archived.map(habitRow)}</View> : (
          <Text style={[styles.body, { color: colors.muted }]}>No archived habits.</Text>
        )}
      </>}
    </ScrollView>;
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={() => { if (!locked) onBack(); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView key={panel.kind} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, styles.editorContent]}>
          {header}
          {panel.kind === 'editor' && (habit || panel.habitId === null) && (
            <HabitEditor key={habit?.id ?? 'new'} {...{ habit, today, colors, phase, onSave, onRetry }}
              lifecyclePending={lifecyclePending} />
          )}
          {habit && 'habitId' in panel && (
            <HabitLifecycleActions key={`${panel.kind}-${habit.id}`} kind={panel.kind}
              {...{ habit, checkIns, quantityEntries, colors, phase, lifecyclePending, onBack, onRequestDelete, onLifecycleChange, onRetryLifecycle }} />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function HabitEditor({ habit, today, colors, phase, lifecyclePending, onSave, onRetry }:
  Pick<Props, 'today' | 'colors' | 'phase' | 'lifecyclePending' | 'onSave' | 'onRetry'> & { habit?: Habit }) {
  const nextMonday = weekFor(today, 1)[0].date;
  const schedule = habit && habitScheduleFor(habit, localDateKey(nextMonday));
  const [label, setLabel] = useState(habit?.label ?? '');
  const [weekdayMask, setWeekdayMask] = useState(habit ? schedule?.weekdayMask ?? 0 : allWeekdays);
  const [quantity, setQuantity] = useState(Boolean(habit?.quantity));
  const [unit, setUnit] = useState(habit?.quantity?.unit ?? '');
  const [target, setTarget] = useState(schedule?.target === undefined ? '' : formatQuantityAmount(schedule.target));
  const [increment, setIncrement] = useState(habit?.quantity ? formatQuantityAmount(habit.quantity.increment) : '');
  const [error, setError] = useState<string>();
  const { fontScale } = useWindowDimensions();
  const disabled = phase !== 'ready';
  const effective = (habit ? nextMonday : today).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const message = lifecyclePending ? undefined :
    phase === 'saving' ? 'Saving habit…' : phase === 'saveError' ? 'Couldn’t save the habit.' : error;
  const inputStyle = [styles.input, { backgroundColor: colors.currentDay, color: colors.text }];

  return (
    <>
      <Text style={[styles.body, { color: colors.text }]}>Habit name</Text>
      <TextInput accessibilityLabel="Habit name" value={label} onChangeText={(name) => { setLabel(name); setError(undefined); }}
        autoCapitalize="sentences" maxLength={habitNameLimit} editable={!disabled}
        style={inputStyle} />
      {!habit && (
        <>
          <Text accessibilityRole="header" style={[styles.body, { color: colors.text }]}>Track with</Text>
          <View style={styles.weekdays}>
            {(['Checkbox', 'Quantity'] as const).map((type) => {
              const selected = quantity === (type === 'Quantity');
              return (
                <Pressable key={type} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }}
                  disabled={disabled} onPress={() => { setQuantity(type === 'Quantity'); setError(undefined); }}
                  style={[styles.target, styles.weekday, {
                    borderColor: colors.border, backgroundColor: selected ? colors.currentDay : colors.surface,
                  }]}>
                  <Text style={[styles.body, { color: colors.text }]}>{type}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
      {quantity && (
        <>
          {habit ? (
            <Text style={[styles.body, { color: colors.text }]}>Unit · {unit}</Text>
          ) : (
            <>
              <Text style={[styles.body, { color: colors.text }]}>Unit</Text>
              <TextInput accessibilityLabel="Quantity unit" value={unit} style={inputStyle} editable={!disabled}
                maxLength={quantityUnitLimit} onChangeText={(value) => { setUnit(value); setError(undefined); }} />
            </>
          )}
          <Text style={[styles.body, { color: colors.text }]}>Daily target</Text>
          <TextInput accessibilityLabel="Daily target" value={target} style={inputStyle} editable={!disabled}
            keyboardType="decimal-pad" onChangeText={(value) => { setTarget(value); setError(undefined); }} />
          <Text style={[styles.body, { color: colors.text }]}>Amount per tap</Text>
          <TextInput accessibilityLabel="Amount per tap" value={increment} style={inputStyle} editable={!disabled}
            keyboardType="decimal-pad" onChangeText={(value) => { setIncrement(value); setError(undefined); }} />
          <Text style={{ color: colors.muted }}>
            {habit ? 'Amount per tap updates on save. Use up to three decimal places.' : 'Use up to three decimal places.'}
          </Text>
        </>
      )}
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Repeat on</Text>
      <View style={[styles.weekdays, styles.repeatDays]}>
        {weekFor(today, 0).map(({ date, key }) => {
          const bit = 1 << date.getDay();
          const selected = Boolean(weekdayMask & bit);
          const weekday = date.toLocaleDateString('en-GB', { weekday: 'long' });
          return (
            <Pressable key={key} accessibilityRole="checkbox" accessibilityLabel={weekday}
              accessibilityState={{ checked: selected, disabled }} disabled={disabled}
              style={({ pressed }) => [styles.target, styles.repeatDay, {
                minWidth: Math.max(44, 36 * fontScale),
                backgroundColor: selected ? colors.text : colors.background,
              }, pressed && styles.pressed]}
              onPress={() => { setWeekdayMask((mask) => mask ^ bit); setError(undefined); }}>
              <Text style={[styles.dayLabel, { color: selected ? colors.background : colors.text }]}>{weekday.slice(0, 3)}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.caption, { color: colors.muted }]}>
        {habit ? (quantity ? 'Schedule and target changes start ' : 'Schedule changes start ') : 'Starts today, '}{effective}.
      </Text>
      {habit && <Text style={[styles.caption, { color: colors.muted }]}>Past check-ins stay in your history.</Text>}
      {message && <Text accessibilityLiveRegion="polite" style={[styles.body, { color: colors.text }]}>{message}</Text>}
      {!lifecyclePending && (
        <View style={styles.editorFooter}>
          <Action primary label={phase === 'saveError' ? 'Retry save' : 'Save habit'} colors={colors} disabled={phase === 'saving'}
            onPress={() => {
              if (phase === 'saveError') void onRetry().then(setError);
              else void onSave({
                label, weekdayMask,
                ...(quantity && { quantity: { unit, target: parseQuantityAmount(target), increment: parseQuantityAmount(increment) } }),
              }).then(setError);
            }} />
        </View>
      )}
    </>
  );
}

function HabitLifecycleActions({
  kind, habit, checkIns, quantityEntries, colors, phase, lifecyclePending, onBack, onRequestDelete, onLifecycleChange, onRetryLifecycle,
}: Pick<Props, 'checkIns' | 'quantityEntries' | 'colors' | 'phase' | 'lifecyclePending' | 'onBack' | 'onRequestDelete' | 'onLifecycleChange' | 'onRetryLifecycle'> & {
  kind: 'editor' | 'archived' | 'delete'; habit: Habit;
}) {
  const [error, setError] = useState<string>();
  const disabled = phase !== 'ready';
  const checkInCount = kind === 'delete' ? countHabitCheckIns(checkIns, habit.id, quantityEntries) : 0;
  const message = lifecyclePending
    ? phase === 'saving' ? 'Saving habit…' : 'Couldn’t save the habit change.'
    : error;
  return (
    <>
      {kind === 'archived' && <Text style={[styles.heading, { color: colors.text }]}>{habit.label}</Text>}
      {kind === 'delete' && (
        <Text style={[styles.body, { color: colors.text }]}>
          Delete {habit.label} and {checkInCount} saved {checkInCount === 1 ? 'check-in' : 'check-ins'}? This cannot be undone.
        </Text>
      )}
      {message && <Text accessibilityLiveRegion="polite" style={[styles.body, { color: colors.text }]}>{message}</Text>}
      {lifecyclePending && phase === 'saveError' && (
        <Action label="Retry save" colors={colors} onPress={() => void onRetryLifecycle().then(setError)} />
      )}
      {!lifecyclePending && kind === 'editor' && (
        <Action centered label="Archive habit" colors={colors} disabled={disabled}
          onPress={() => void onLifecycleChange({ action: 'archive', id: habit.id }).then(setError)} />
      )}
      {!lifecyclePending && kind === 'archived' && (
        <>
          <Action primary label="Restore" colors={colors} disabled={disabled}
            onPress={() => void onLifecycleChange({ action: 'restore', id: habit.id }).then(setError)} />
          <Action label="Delete permanently…" colors={colors} disabled={disabled} onPress={onRequestDelete} />
        </>
      )}
      {!lifecyclePending && kind === 'delete' && (
        <>
          <Action primary label="Cancel" colors={colors} disabled={disabled} onPress={onBack} />
          <Action label="Delete permanently" colors={colors} disabled={disabled || !habit.archived}
            onPress={() => void onLifecycleChange({ action: 'delete', id: habit.id, confirmedCheckIns: checkInCount }).then(setError)} />
        </>
      )}
    </>
  );
}

function Action({ label, accessibilityLabel, colors, primary = false, centered = false, disabled = false, onPress }: {
  label: string; accessibilityLabel?: string; colors: Colors; primary?: boolean; centered?: boolean;
  disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress} style={({ pressed }) => [
        styles.target, centered && styles.centered, primary && [styles.primary, { backgroundColor: disabled ? colors.border : colors.text }],
        pressed && styles.pressed,
      ]}>
      <Text style={[
        styles.actionLabel, primary && typography.primary,
        { color: disabled ? colors.muted : primary ? colors.background : colors.text },
      ]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: layout.pageInset, paddingTop: 2, paddingBottom: 24, gap: 14 },
  editorContent: { flexGrow: 1, paddingTop: 12 },
  editorFooter: { marginTop: 'auto', paddingTop: 24 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 14 },
  masthead: { minHeight: 44 },
  title: { ...typography.title, marginBottom: 16 },
  heading: { fontSize: 17, fontWeight: '700', marginTop: 16 },
  body: { fontSize: 16 },
  caption: { fontSize: 15, flexShrink: 1 },
  habitList: { marginBottom: 6 },
  habitRow: { minHeight: 75, paddingVertical: 6 },
  habitName: { fontSize: 18, fontWeight: '600', marginBottom: 4 },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: '55%' },
  target: { ...controls.target, maxWidth: '100%' },
  centered: { alignItems: 'center' },
  primary: { ...controls.primary, paddingHorizontal: 18, paddingVertical: 7 },
  actionLabel: { fontSize: 16, fontWeight: '600' },
  pressed: controls.pressed,
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  endDivider: { borderBottomWidth: StyleSheet.hairlineWidth },
  input: { minHeight: 58, paddingHorizontal: 16, paddingVertical: 8, fontSize: 18, borderRadius: 12 },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  weekday: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 4 },
  repeatDays: { gap: 4, marginBottom: 14 },
  repeatDay: { flexGrow: 1, alignItems: 'center', borderRadius: 13, minHeight: 46, paddingVertical: 4 },
  dayLabel: { fontSize: 13, fontWeight: '600' },
});
