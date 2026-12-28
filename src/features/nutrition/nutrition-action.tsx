import { Pressable, StyleSheet, Text } from 'react-native';

import { palettes } from '../../theme/palette';

export function Action({ label, onPress, primary = false, disabled, colors }: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled: boolean;
  colors: typeof palettes.ink;
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[nutritionActionStyle, { backgroundColor: primary ? colors.text : colors.surface, borderColor: colors.border }]}>
    <Text style={{ color: primary ? colors.background : colors.text }}>{label}</Text>
  </Pressable>;
}

export const nutritionActionStyle = StyleSheet.create({
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, borderWidth: 1, borderRadius: 22 },
}).action;
