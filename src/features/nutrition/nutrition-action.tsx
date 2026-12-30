import { Pressable, StyleSheet, Text } from 'react-native';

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
    style={[
      nutritionActionStyle,
      variant === 'quiet' && styles.quiet,
      primary && styles.primary,
      { backgroundColor: primary ? colors.text : 'transparent', borderColor: colors.border, opacity: disabled ? 0.5 : 1 },
    ]}>
    <Text style={{ color: primary ? colors.background : colors.text, fontWeight: primary ? '600' : '500', textAlign: 'center' }}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  action: { minHeight: 44, flexShrink: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12, borderWidth: 1, borderRadius: 10 },
  quiet: { minWidth: 44, paddingHorizontal: 6, borderWidth: 0 },
  primary: { minHeight: 52, borderWidth: 0 },
});

export const nutritionActionStyle = styles.action;
