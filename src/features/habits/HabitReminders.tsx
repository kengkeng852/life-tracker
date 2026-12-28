import { useState, useSyncExternalStore } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { palettes } from '../../theme/palette';
import { habitReminderDays, isHabitReminderTime } from './habit-reminders';
import { localHabitReminders } from './local-habit-reminders';

type Colors = typeof palettes.ink;

export function HabitReminders({ colors, onClose }: { colors: Colors; onClose: () => void }) {
  const { phase, time } = useSyncExternalStore(
    localHabitReminders.subscribe, localHabitReminders.getSnapshot, localHabitReminders.getServerSnapshot,
  );
  const [draft, setDraft] = useState<string>();
  const [validation, setValidation] = useState(false);
  const busy = phase === 'loading' || phase === 'saving';
  const displayedTime = draft ?? time ?? '08:00';
  const message = {
    loading: 'Loading reminders…',
    saving: 'Updating reminders…',
    ready: time ? `Reminders are on at ${time}.` : 'Reminders are off.',
    blocked: 'Notifications are off in device settings. Allow them there, then try again.',
    error: 'Couldn’t update reminder scheduling. Try again.',
    unsupported: 'Habit reminders are available on iPhone and Android.',
  }[phase];

  function save() {
    const next = displayedTime.trim();
    const valid = isHabitReminderTime(next);
    setValidation(!valid);
    if (valid) void localHabitReminders.setTime(next);
  }

  return (
    <Modal presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView style={{ backgroundColor: colors.background }}
        contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled">
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Habit reminders</Text>
          <Action label="Done" colors={colors} onPress={onClose} />
        </View>
        {phase !== 'unsupported' && (
          <>
            <Text style={{ color: colors.muted }}>
              Get one reminder on each day with a scheduled habit. Opening the app refreshes the next {habitReminderDays} days.
              Settings apply to this device.
            </Text>
            <Text style={{ color: colors.text }}>Time (24-hour HH:MM)</Text>
            <TextInput accessibilityLabel="Reminder time" value={displayedTime} editable={!busy} maxLength={5}
              onChangeText={(value) => { setDraft(value); setValidation(false); }}
              style={[styles.input, { borderColor: colors.border, color: colors.text, backgroundColor: colors.surface }]} />
            {validation && <Text accessibilityRole="alert" style={{ color: colors.text }}>Enter a time like 08:30 or 19:00.</Text>}
          </>
        )}
        <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{message}</Text>
        {phase !== 'unsupported' && (
          <View style={styles.row}>
            <Action label={time ? 'Save reminder time' : 'Enable reminders'} colors={colors} disabled={busy} onPress={save} />
            {time && <Action label="Turn off reminders" colors={colors} disabled={busy} onPress={() => void localHabitReminders.setTime(null)} />}
            {phase === 'error' && <Action label="Retry scheduling" colors={colors} onPress={() => void localHabitReminders.refresh()} />}
          </View>
        )}
      </ScrollView>
    </Modal>
  );
}

function Action({ label, colors, disabled = false, onPress }: {
  label: string; colors: Colors; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Text style={{ color: disabled ? colors.muted : colors.text, textDecorationLine: 'underline' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: 20, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 },
  heading: { fontSize: 26, fontWeight: '700', flexShrink: 1 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, fontSize: 16 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  pressed: { opacity: 0.65 },
});
