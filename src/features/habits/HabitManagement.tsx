import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { allWeekdays, type Habit, habitScheduleMask, localDateKey, weekFor } from './checkIns';
import { type HabitDraft, habitNameLimit } from './habitChanges';
import type { palettes } from './palette';

type Colors = typeof palettes.ink;
export type ManagementPanel = { kind: 'list' } | { kind: 'editor'; habitId: string | null; fromHistory: boolean };

type Props = {
  colors: Colors;
  habits: readonly Habit[];
  panel: ManagementPanel;
  today: Date;
  phase: 'ready' | 'saving' | 'saveError';
  onBack: () => void;
  onHistory: (id: string) => void;
  onEdit: (id: string | null) => void;
  onSave: (draft: HabitDraft) => Promise<string | undefined>;
  onRetry: () => Promise<string | undefined>;
};

export function HabitManagement({ colors, habits, panel, today, phase, onBack, onHistory, onEdit, onSave, onRetry }: Props) {
  const editing = panel.kind === 'editor';
  const habit = editing ? habits.find(({ id }) => id === panel.habitId) : undefined;
  const title = editing ? (habit ? 'Edit habit' : 'New habit') : 'Manage habits';
  const backLabel = editing ? (panel.fromHistory ? 'Back to history' : 'Back to manage') : 'Done';
  const locked = phase !== 'ready';

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={() => { if (!locked) onBack(); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.screen, { backgroundColor: colors.background }]}>
        <ScrollView key={panel.kind} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}>
          <View style={styles.row}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
            <Action label={backLabel} colors={colors} disabled={locked} onPress={onBack} />
          </View>
          {editing ? (
            <HabitEditor key={habit?.id ?? 'new'} {...{ habit, today, colors, phase, onSave, onRetry }} />
          ) : (
            <>
              <Action label="Add habit" colors={colors} onPress={() => onEdit(null)} />
              {habits.map(({ id, label }) => (
                <View key={id} style={[styles.row, styles.divider, { borderColor: colors.border }]}>
                  <Pressable accessibilityRole="button" accessibilityLabel={label + ' history'}
                    style={[styles.target, styles.name]} onPress={() => onHistory(id)}>
                    <Text style={[styles.body, { color: colors.text }]}>{label}</Text>
                  </Pressable>
                  <Action label="Edit" accessibilityLabel={`Edit ${label}`} colors={colors} onPress={() => onEdit(id)} />
                </View>
              ))}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function HabitEditor({ habit, today, colors, phase, onSave, onRetry }: Pick<Props, 'today' | 'colors' | 'phase' | 'onSave' | 'onRetry'> & { habit?: Habit }) {
  const nextMonday = weekFor(today, 1)[0].date;
  const [label, setLabel] = useState(habit?.label ?? '');
  const [weekdayMask, setWeekdayMask] = useState(habit ? habitScheduleMask(habit, localDateKey(nextMonday)) : allWeekdays);
  const [error, setError] = useState<string>();
  const disabled = phase !== 'ready';
  const effective = (habit ? nextMonday : today).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const message = phase === 'saving' ? 'Saving habit…' : phase === 'saveError' ? 'Couldn’t save the habit.' : error;

  return (
    <>
      <Text style={[styles.body, { color: colors.text }]}>Name</Text>
      <TextInput accessibilityLabel="Habit name" value={label} onChangeText={(name) => { setLabel(name); setError(undefined); }}
        autoCapitalize="sentences" maxLength={habitNameLimit} editable={!disabled}
        style={[styles.input, { borderColor: colors.border, backgroundColor: colors.surface, color: colors.text }]} />
      <Text accessibilityRole="header" style={[styles.body, { color: colors.text }]}>Repeat on</Text>
      <Text style={{ color: colors.muted }}>{habit ? 'Schedule changes start ' : 'Starts today, '}{effective}</Text>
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
      <Action label={phase === 'saveError' ? 'Retry save' : 'Save habit'} colors={colors} disabled={phase === 'saving'}
        onPress={() => {
          if (phase === 'saveError') void onRetry().then(setError);
          else void onSave({ label, weekdayMask }).then(setError);
        }} />
    </>
  );
}

function Action({ label, accessibilityLabel, colors, disabled = false, onPress }: {
  label: string; accessibilityLabel?: string; colors: Colors; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.target, pressed && styles.pressed]}>
      <Text style={[styles.body, styles.link, { color: disabled ? colors.muted : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 14 },
  title: { fontSize: 26, fontWeight: '700', flexShrink: 1 },
  body: { fontSize: 16 },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: '65%' },
  target: { minHeight: 44, minWidth: 44, maxWidth: '100%', justifyContent: 'center' },
  link: { textDecorationLine: 'underline' },
  pressed: { opacity: 0.65 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
  input: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16, borderWidth: 1, borderRadius: 8 },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  weekday: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 4 },
});
