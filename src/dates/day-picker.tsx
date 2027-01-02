import { useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { actionFeedback, controls, layout, typography } from '../theme/foundations';
import type { palettes } from '../theme/palette';
import { availableLocalDays, changeLocalDatePart, localDateKey, parseLocalDate, type LocalDatePart } from './local-date';

type Colors = typeof palettes.ink;
const parts = ['month', 'year', 'day'] as const;
const labels = { month: 'Month', year: 'Year', day: 'Day' };
const months = Array.from({ length: 12 }, (_, month) =>
  new Date(2000, month, 1).toLocaleDateString('en-GB', { month: 'long' }));

function PickerButton({ colors, children, label, selected, disabled, primary, onPress }: {
  colors: Colors; children: string; label?: string; selected?: boolean; disabled?: boolean;
  primary?: boolean; onPress: () => void;
}) {
  const filled = primary || selected;
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [
      styles.button, filled && { backgroundColor: colors.text }, primary && controls.primary, actionFeedback(pressed, disabled),
    ]}>
    <Text style={[styles.buttonText, primary && typography.primary, { color: filled ? colors.background : colors.text }]}>{children}</Text>
  </Pressable>;
}

function PickerRow({ colors, label, accessibilityLabel = label, value, expanded, disabled, onPress }: {
  colors: Colors; label: string; accessibilityLabel?: string; value: string; expanded?: boolean;
  disabled?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityValue={{ text: value }}
    accessibilityState={{ expanded, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [
      styles.row, { borderColor: colors.border }, actionFeedback(pressed, disabled),
    ]}>
    <Text style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
    <Text style={[styles.rowValue, { color: colors.text }]}>{value}</Text>
  </Pressable>;
}

export function DayPicker({ colors, dateKey, empty = false, disabled, onChange }: {
  colors: Colors; dateKey: string; empty?: boolean; disabled?: boolean; onChange: (dateKey: string) => void;
}) {
  const [expanded, setExpanded] = useState<LocalDatePart | null>(null);
  const [decade, setDecade] = useState(0);
  const date = parseLocalDate(dateKey) ?? new Date();
  const selected = { year: date.getFullYear(), month: date.getMonth(), day: date.getDate() };
  const firstYear = Math.max(1, decade);

  function choose(part: LocalDatePart, option: number) {
    const key = changeLocalDatePart(selected, part, option);
    if (!key) return;
    onChange(key);
    setExpanded(null);
  }

  function optionLabel(part: LocalDatePart, option: number) {
    return part === 'month' ? months[option] : String(option);
  }

  function options(part: LocalDatePart) {
    if (part === 'day') return availableLocalDays(selected.year, selected.month);
    if (part === 'month') return months.map((_, index) => index);
    return Array.from({ length: decade + 10 - firstYear }, (_, index) => firstYear + index);
  }

  return <View>
    {parts.map((part) => <View key={part}>
      <PickerRow colors={colors} label={labels[part]} value={empty ? 'Choose' : optionLabel(part, selected[part])}
        expanded={expanded === part} disabled={disabled} onPress={() => {
          if (part === 'year') setDecade(Math.floor(selected.year / 10) * 10);
          setExpanded(expanded === part ? null : part);
        }} />
      {expanded === part && <View style={[styles.options, { borderColor: colors.border }]}>
        {part === 'year' && <View style={styles.line}>
          <PickerButton colors={colors} label="Previous decade" disabled={disabled || decade === 0}
            onPress={() => setDecade(decade - 10)}>‹</PickerButton>
          <Text accessibilityLiveRegion="polite" style={[styles.rowLabel, { color: colors.text }]}>{`${firstYear}–${decade + 9}`}</Text>
          <PickerButton colors={colors} label="Next decade" disabled={disabled || decade === 9990}
            onPress={() => setDecade(decade + 10)}>›</PickerButton>
        </View>}
        <View style={styles.choices}>
          {options(part).map((option) => <PickerButton key={option} colors={colors} selected={!empty && selected[part] === option}
            disabled={disabled} onPress={() => choose(part, option)}>{optionLabel(part, option)}</PickerButton>)}
        </View>
      </View>}
    </View>)}
  </View>;
}

export function DayPickerField({ colors, dateKey, accessibilityLabel, disabled, onChange }: {
  colors: Colors; dateKey: string; accessibilityLabel?: string; disabled?: boolean; onChange: (dateKey: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const date = parseLocalDate(dateKey);
  const value = date?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) ?? dateKey;
  const close = () => setDraft(null);
  return <>
    <PickerRow colors={colors} label="Date" accessibilityLabel={accessibilityLabel} value={value} disabled={disabled}
      onPress={() => {
        Keyboard.dismiss();
        setDraft(date ? dateKey : localDateKey(new Date()));
      }} />
    {draft !== null && <Modal testID="day-picker-sheet" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.line}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Choose date</Text>
            <PickerButton colors={colors} onPress={close}>Cancel</PickerButton>
          </View>
          <DayPicker colors={colors} dateKey={draft} onChange={setDraft} />
        </ScrollView>
        <View style={styles.footer}>
          <PickerButton colors={colors} primary onPress={() => { close(); onChange(draft); }}>Use date</PickerButton>
        </View>
      </SafeAreaView>
    </Modal>}
  </>;
}

const styles = StyleSheet.create({
  row: { ...controls.target, minHeight: 54, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    flexWrap: 'wrap', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
  rowLabel: { flexShrink: 1 },
  rowValue: { flexShrink: 1, textAlign: 'right' },
  options: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 6 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  button: { ...controls.target, maxWidth: '100%', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 5,
    borderRadius: layout.controlRadius },
  buttonText: { textAlign: 'center', fontWeight: '600' },
  sheet: { flex: 1 },
  content: { padding: layout.pageInset, gap: 12 },
  title: { ...typography.title, flexShrink: 1 },
  footer: { paddingHorizontal: layout.pageInset, paddingVertical: 12 },
});
