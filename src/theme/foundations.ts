export const layout = { pageInset: 20, controlRadius: 12 } as const;

export const typography = {
  title: { fontSize: 30, fontWeight: '700' },
  primary: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
} as const;

export const controls = {
  target: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  primary: { minHeight: 52, borderRadius: layout.controlRadius, alignItems: 'center' },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.5 },
} as const;

export function actionFeedback(pressed: boolean, disabled = false) {
  if (disabled) return controls.disabled;
  return pressed && controls.pressed;
}
