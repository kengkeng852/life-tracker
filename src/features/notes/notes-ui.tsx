import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { actionFeedback, controls, layout, typography } from '../../theme/foundations';
import type { palettes } from '../../theme/palette';

export type NotesColors = typeof palettes.ink;

export function NoteFrame({ colors, children, action }: { colors: NotesColors; children: ReactNode; action?: ReactNode }) {
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    style={[styles.page, { backgroundColor: colors.background }]}>
    {children}
    {action && <View style={styles.footer}>{action}</View>}
  </KeyboardAvoidingView>;
}

export function NotesPage({ colors, children, action }: { colors: NotesColors; children: ReactNode; action?: ReactNode }) {
  return <NoteFrame colors={colors} action={action}>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={notesStyles.content}>
      {children}
    </ScrollView>
  </NoteFrame>;
}

export function NotesTitle({ colors, title, back, left, right }: {
  colors: NotesColors; title: string; back?: () => void; left?: string; right?: ReactNode;
}) {
  return <View style={styles.titleBlock}>
    <View style={notesStyles.line}>
      {back ? <NotesButton colors={colors} label="Back" onPress={back} muted>‹ Back</NotesButton>
        : <Text style={[styles.left, { color: colors.muted }]}>{left}</Text>}
      {right}
    </View>
    <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{title}</Text>
  </View>;
}

export function NotesButton({ children, colors, label, onPress, primary, muted, disabled }: {
  children: string; colors: NotesColors; label?: string; onPress: () => void; primary?: boolean; muted?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [
      styles.button, primary && styles.primary,
      primary && { backgroundColor: colors.text },
      actionFeedback(pressed, disabled),
    ]}>
    <Text style={[styles.buttonText, primary ? typography.primary : !muted && styles.bold, {
      color: primary ? colors.background : muted ? colors.muted : colors.text,
    }]}>{children}</Text>
  </Pressable>;
}

export function NotesRow({ colors, label, value, onPress, accessibilityLabel, hint, checked, disabled }: {
  colors: NotesColors; label: string; value?: string; onPress?: () => void; accessibilityLabel?: string; hint?: string;
  checked?: boolean; disabled?: boolean;
}) {
  const content = <>
    <Text style={[styles.rowText, { color: colors.text }]}>{label}</Text>
    {value !== undefined && <Text style={[styles.rowValue, { color: colors.text }]}>{value}</Text>}
  </>;
  const style = [notesStyles.line, notesStyles.rule, { borderColor: colors.border }];
  return onPress
    ? <Pressable accessibilityRole={checked === undefined ? 'button' : 'radio'}
        accessibilityLabel={accessibilityLabel ?? label} accessibilityHint={hint} accessibilityState={{ checked, disabled }}
        disabled={disabled} onPress={onPress} style={({ pressed }) => [style, pressed && { backgroundColor: colors.currentDay }]}>
        {content}
      </Pressable>
    : <View style={style}>{content}</View>;
}

export function NotesField({ colors, label, ...input }: TextInputProps & { colors: NotesColors; label: string }) {
  return <View style={[notesStyles.line, notesStyles.rule, { borderColor: colors.border }]}>
    <Text style={[styles.rowText, { color: colors.text }]}>{label}</Text>
    <TextInput accessibilityLabel={label} {...input} placeholderTextColor={colors.muted}
      style={[styles.input, { color: colors.text }]} />
  </View>;
}

export function NotesHeading({ colors, children, live }: { colors: NotesColors; children: string; live?: boolean }) {
  return <Text accessibilityRole="header" accessibilityLiveRegion={live ? 'polite' : undefined}
    style={[styles.heading, { color: colors.text }]}>{children}</Text>;
}

export function NotesMessage({ colors, children, alert }: { colors: NotesColors; children: string; alert?: boolean }) {
  return <Text accessibilityRole={alert ? 'alert' : undefined} accessibilityLiveRegion="polite"
    style={[styles.message, { color: alert ? colors.text : colors.muted }]}>{children}</Text>;
}

export const notesStyles = StyleSheet.create({
  content: { paddingHorizontal: layout.pageInset, paddingBottom: 16, width: '100%', maxWidth: 640, alignSelf: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 10 },
  rule: { minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth },
});

const styles = StyleSheet.create({
  page: { flex: 1 },
  footer: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: layout.pageInset, paddingTop: 8, paddingBottom: 24 },
  titleBlock: { marginBottom: 26 },
  title: { ...typography.title, marginTop: 10 },
  left: { flexShrink: 1, paddingVertical: 8, fontSize: 15 },
  button: { ...controls.target, maxWidth: '100%', flexShrink: 1, paddingVertical: 6 },
  buttonText: { fontSize: 16, textAlign: 'center' },
  bold: { fontWeight: '700' },
  primary: { ...controls.primary, paddingHorizontal: 12 },
  rowText: { flexShrink: 1, fontSize: 16, paddingVertical: 8 },
  rowValue: { flexShrink: 1, fontSize: 16, paddingVertical: 8, textAlign: 'right' },
  heading: { fontSize: 20, fontWeight: '700', marginTop: 14, marginBottom: 18 },
  input: { minHeight: 44, minWidth: 0, maxWidth: '100%', flexBasis: '58%', flexGrow: 1, flexShrink: 1, fontSize: 16, textAlign: 'right', paddingVertical: 8 },
  message: { fontSize: 15, marginTop: 10, marginBottom: 14 },
});
