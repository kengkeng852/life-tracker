import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { allWeekdays, type CheckIns, countHabitCheckIns, type Habit, habitScheduleFor, localDateKey, weekFor } from './checkIns';
import { type HabitDraft, type HabitLifecycleChange, habitNameLimit } from './habitChanges';
import { formatQuantityAmount, parseQuantityAmount, quantityUnitLimit, type QuantityEntries } from './quantity';
import type { palettes } from '../../theme/palette';

type Colors = typeof palettes.ink;
export type ManagementPanel =
  | { kind: 'list' }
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
  onReminders: () => void;
  onRequestDelete: () => void;
  onLifecycleChange: (change: HabitLifecycleChange) => Promise<string | undefined>;
  onRetryLifecycle: () => Promise<string | undefined>;
  onSave: (draft: HabitDraft) => Promise<string | undefined>;
  onRetry: () => Promise<string | undefined>;
};

export function HabitManagement({
  colors, habits, checkIns, quantityEntries, panel, today, phase, lifecyclePending, onBack, onHistory, onEdit, onReminders,
  onRequestDelete, onLifecycleChange, onRetryLifecycle, onSave, onRetry,
}: Props) {
  const habit = panel.kind === 'list' ? undefined : habits.find(({ id }) => id === panel.habitId);
  const title = {
    list: 'Manage habits',
    editor: panel.kind === 'editor' && panel.habitId === null ? 'New habit' : 'Edit habit',
    archived: 'Archived habit',
    delete: 'Delete habit?',
  }[panel.kind];
  const backLabel = panel.kind === 'list' ? 'Done' : panel.fromHistory ? 'Back to history' : 'Back to manage';
  const locked = phase !== 'ready';
  const active = habits.filter(({ archived }) => !archived);
  const archived = habits.filter((item) => item.archived);

  function habitRow({ id, label, archived }: Habit) {
    const action = archived ? 'Restore or delete' : 'Edit';
    return (
      <View key={id} style={[styles.row, styles.divider, { borderColor: colors.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={label + ' history'}
          style={[styles.target, styles.name]} onPress={() => onHistory(id)}>
          <Text style={[styles.body, { color: colors.text }]}>{label}</Text>
        </Pressable>
        <Action label={action} accessibilityLabel={`${action} ${label}`} colors={colors} onPress={() => onEdit(id)} />
      </View>
    );
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={() => { if (!locked) onBack(); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView key={panel.kind} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}>
          <View style={styles.row}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
            {panel.kind !== 'delete' && <Action label={backLabel} colors={colors} disabled={locked} onPress={onBack} />}
          </View>
          {panel.kind === 'list' && (
            <>
              <Action primary label="Add habit" colors={colors} onPress={() => onEdit(null)} />
              <Action label="Habit reminders" colors={colors} onPress={onReminders} />
              {active.map(habitRow)}
              {archived.length > 0 && (
                <>
                  <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Archived</Text>
                  {archived.map(habitRow)}
                </>
              )}
            </>
          )}
          {panel.kind === 'editor' && (habit || panel.habitId === null) && (
            <HabitEditor key={habit?.id ?? 'new'} {...{ habit, today, colors, phase, onSave, onRetry }}
              lifecyclePending={lifecyclePending} />
          )}
          {habit && panel.kind !== 'list' && (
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
  const disabled = phase !== 'ready';
  const effective = (habit ? nextMonday : today).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const message = lifecyclePending ? undefined :
    phase === 'saving' ? 'Saving habit…' : phase === 'saveError' ? 'Couldn’t save the habit.' : error;
  const inputStyle = [styles.input, { borderColor: colors.border, backgroundColor: colors.surface, color: colors.text }];

  return (
    <>
      <Text style={[styles.body, { color: colors.text }]}>Name</Text>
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
      <Text accessibilityRole="header" style={[styles.body, { color: colors.text }]}>Repeat on</Text>
      <Text style={{ color: colors.muted }}>
        {habit ? (quantity ? 'Schedule and target changes start ' : 'Schedule changes start ') : 'Starts today, '}{effective}
      </Text>
      <View style={styles.weekdays}>
        {weekFor(today, 0).map(({ date, key }) => {
          const bit = 1 << date.getDay();
          const selected = Boolean(weekdayMask & bit);
          const weekday = date.toLocaleDateString(undefined, { weekday: 'long' });
          return (
            <Pressable key={key} accessibilityRole="checkbox" accessibilityLabel={weekday}
              accessibilityState={{ checked: selected, disabled }} disabled={disabled}
              style={({ pressed }) => [styles.target, styles.weekday, {
                borderColor: colors.border,
                backgroundColor: selected ? colors.currentDay : colors.surface,
              }, pressed && styles.pressed]}
              onPress={() => { setWeekdayMask((mask) => mask ^ bit); setError(undefined); }}>
              <Text style={[styles.body, { color: colors.text }]}>{selected ? '✓' : '○'} {weekday}</Text>
            </Pressable>
          );
        })}
      </View>
      {message && <Text accessibilityLiveRegion="polite" style={[styles.body, { color: colors.text }]}>{message}</Text>}
      {!lifecyclePending && (
        <Action primary label={phase === 'saveError' ? 'Retry save' : 'Save habit'} colors={colors} disabled={phase === 'saving'}
          onPress={() => {
            if (phase === 'saveError') void onRetry().then(setError);
            else void onSave({
              label, weekdayMask,
              ...(quantity && { quantity: { unit, target: parseQuantityAmount(target), increment: parseQuantityAmount(increment) } }),
            }).then(setError);
          }} />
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
        <Action label="Archive habit" colors={colors} disabled={disabled}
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

function Action({ label, accessibilityLabel, colors, primary = false, disabled = false, onPress }: {
  label: string; accessibilityLabel?: string; colors: Colors; primary?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress} style={({ pressed }) => [
        styles.target, primary && styles.primary, primary && { backgroundColor: disabled ? colors.border : colors.text },
        pressed && styles.pressed,
      ]}>
      <Text style={[
        styles.body, primary ? styles.primaryLabel : styles.link,
        { color: disabled ? colors.muted : primary ? colors.background : colors.text },
      ]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 14 },
  title: { fontSize: 26, fontWeight: '700', flexShrink: 1 },
  heading: { fontSize: 18, fontWeight: '700', marginTop: 8 },
  body: { fontSize: 16 },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: '65%' },
  target: { minHeight: 44, minWidth: 44, maxWidth: '100%', justifyContent: 'center' },
  link: { textDecorationLine: 'underline' },
  primary: { alignSelf: 'flex-start', borderRadius: 24, paddingHorizontal: 18, paddingVertical: 7 },
  primaryLabel: { fontWeight: '700' },
  pressed: { opacity: 0.65 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  input: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16, borderWidth: 1, borderRadius: 8 },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  weekday: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 4 },
});
