import { Pressable, StyleSheet, Text } from 'react-native';

import { actionFeedback, controls, typography } from '../../theme/foundations';
import { palettes } from '../../theme/palette';

export function Action({ label, onPress, primary = false, disabled, colors, variant = 'button', accessibilityLabel, busy = false }: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled: boolean;
  colors: typeof palettes.ink;
  variant?: 'button' | 'quiet';
  accessibilityLabel?: string;
  busy?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ busy, disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [
      nutritionActionStyle,
      variant === 'quiet' && styles.quiet,
      primary && styles.primary,
      { backgroundColor: primary ? colors.text : 'transparent', borderColor: colors.border },
      actionFeedback(pressed, disabled),
    ]}>
    <Text style={[styles.label, primary && typography.primary, { color: primary ? colors.background : colors.text }]}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  action: { ...controls.target, flexShrink: 1, alignItems: 'center', paddingHorizontal: 12, borderWidth: 1, borderRadius: 10 },
  label: { fontWeight: '500', textAlign: 'center' },
  quiet: { paddingHorizontal: 6, borderWidth: 0 },
  primary: { ...controls.primary, borderWidth: 0 },
});

export const nutritionActionStyle = styles.action;
