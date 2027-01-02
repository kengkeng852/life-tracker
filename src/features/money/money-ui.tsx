import type { ComponentRef, ReactNode, Ref } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { actionFeedback, controls, layout, typography } from '../../theme/foundations';
import { parseLocalDate } from '../../dates/local-date';
import type { palettes } from '../../theme/palette';
import type { Period } from './money-period';

export type MoneyColors = typeof palettes.ink | typeof palettes.graphite;

export function moneyDateLabel(key: string, options: Intl.DateTimeFormatOptions) {
  return parseLocalDate(key)?.toLocaleDateString('en-GB', options) ?? key;
}

export function moneyPeriodLabel(start: string, end: string, period: Period) {
  const full = { day: 'numeric', month: 'long', year: 'numeric' } as const;
  if (period === 'Month') return moneyDateLabel(start, { month: 'long', year: 'numeric' });
  if (period === 'Day' || start === end) return moneyDateLabel(start, full);
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const first = sameMonth ? Number(start.slice(8)) : moneyDateLabel(start, sameYear ? { day: 'numeric', month: 'short' } : full);
  return `${first}–${moneyDateLabel(end, full)}`;
}

export function MoneyPage({ children, colors, action, label }: { children: ReactNode; colors: MoneyColors; action?: ReactNode; label?: string }) {
  return <KeyboardAvoidingView style={[styles.page, { backgroundColor: colors.background }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView accessibilityLabel={label} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
    {action && <View style={styles.footer}>{action}</View>}
  </KeyboardAvoidingView>;
}

export function MoneyTitle({ colors, title, back, right }: {
  colors: MoneyColors; title: string; back?: () => void; right?: ReactNode;
}) {
  return <View style={styles.titleBlock}>
    <View style={styles.line}>
      {back && <MoneyButton colors={colors} label="Back" onPress={back} muted>‹ Back</MoneyButton>}
      {right}
    </View>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
  </View>;
}

export function MoneyButton({ children, colors, label, onPress, primary, outlined, disabled, selected, muted }: {
  children: string; colors: MoneyColors; label?: string; onPress: () => void; primary?: boolean; outlined?: boolean;
  disabled?: boolean; selected?: boolean; muted?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [
      styles.button, primary && styles.primary, primary && { backgroundColor: colors.text },
      outlined && [styles.outlined, { borderColor: colors.muted }],
      actionFeedback(pressed, disabled),
    ]}>
    <Text style={[(primary || outlined) && typography.primary, { color: primary ? colors.background : muted ? colors.muted : colors.text }]}>
      {children}
    </Text>
  </Pressable>;
}

export function MoneyRow({ colors, label, value, valueColor, onPress, accessibilityLabel, selected }: {
  colors: MoneyColors; label: string; value?: string; valueColor?: string; onPress?: () => void; accessibilityLabel?: string; selected?: boolean;
}) {
  const content = <>
    <Text style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
    {value !== undefined && <Text style={[styles.rowValue, { color: valueColor ?? colors.text }]}>{value}</Text>}
  </>;
  const style = [styles.line, styles.rule, { borderColor: colors.border }];
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected }} onPress={onPress} style={style}>{content}</Pressable>
    : <View style={style}>{content}</View>;
}

export function MoneyField({ colors, label, ...input }: TextInputProps & { colors: MoneyColors; label: string; ref?: Ref<ComponentRef<typeof TextInput>> }) {
  return <View style={[styles.line, styles.rule, { borderColor: colors.border }]}>
    <Text style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
    <TextInput accessibilityLabel={label} {...input} style={[styles.input, { color: colors.text }]} placeholderTextColor={colors.muted} />
  </View>;
}

export function MoneyHeading({ colors, children }: { colors: MoneyColors; children: ReactNode }) {
  return <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{children}</Text>;
}

export function MoneyNotice({ colors, children, alert }: { colors: MoneyColors; children: string; alert?: boolean }) {
  return <Text accessibilityRole={alert ? 'alert' : undefined} accessibilityLiveRegion="polite"
    style={[styles.notice, { color: alert ? colors.text : colors.muted }]}>{children}</Text>;
}

export const moneyStyles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 10 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 },
  group: { gap: 3 },
});

const styles = StyleSheet.create({
  ...moneyStyles,
  page: { flex: 1 },
  scroll: { paddingTop: 8, paddingHorizontal: layout.pageInset, paddingBottom: 16 },
  footer: { paddingHorizontal: layout.pageInset, paddingTop: 6, paddingBottom: 16 },
  titleBlock: { marginBottom: 19 },
  title: { ...typography.title, marginTop: 1 },
  heading: { fontSize: 20, fontWeight: '700', flexShrink: 1, maxWidth: '100%', marginTop: 10, marginBottom: 9 },
  button: { ...controls.target, maxWidth: '100%', flexShrink: 1, alignItems: 'center', paddingHorizontal: 3, paddingVertical: 5 },
  primary: { ...controls.primary, paddingHorizontal: 12 },
  outlined: { paddingHorizontal: 12, borderWidth: 1, borderRadius: 24 },
  rowLabel: { flexShrink: 1, paddingVertical: 8 },
  rowValue: { flexShrink: 1, textAlign: 'right', paddingVertical: 8 },
  rule: { minHeight: 54, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { minHeight: 44, minWidth: 0, maxWidth: '100%', flexBasis: '58%', flexGrow: 1, flexShrink: 1, fontSize: 15, textAlign: 'right', paddingVertical: 8 },
  notice: { marginVertical: 8 },
});
