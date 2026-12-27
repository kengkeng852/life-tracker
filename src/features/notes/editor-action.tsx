import { Pressable, StyleSheet, Text } from 'react-native';

import type { palettes } from '../../theme/palette';

export function EditorAction({ label, onPress, colors, primary = false, disabled = false }: {
  label: string;
  onPress: () => void;
  colors: typeof palettes.ink;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.action, {
        backgroundColor: primary ? colors.text : colors.surface,
        borderColor: colors.border,
        opacity: pressed || disabled ? 0.65 : 1,
      }]}>
      <Text style={[styles.label, { color: primary ? colors.surface : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  action: { minHeight: 44, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  label: { fontSize: 15, fontWeight: '600' },
});
