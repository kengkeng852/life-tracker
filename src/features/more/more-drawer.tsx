import { controls, layout, typography } from '../../theme/foundations';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { palettes } from '../../theme/palette';

const maxDrawerWidth = 380;
const mainDestinations = [
  { label: 'Habits', href: '/' },
  { label: 'Planner', href: '/planner' },
  { label: 'Nutrition', href: '/nutrition' },
  { label: 'Money', href: '/money' },
  { label: 'Notes', href: '/notes' },
] as const;
const secondaryDestinations = [
  { label: 'Reflection', href: '/reflection' },
  { label: 'Backup', href: '/backup' },
] as const;
const destinations = [...mainDestinations, ...secondaryDestinations];

type Props = {
  colors: typeof palettes.ink;
  pathname: string;
  onClose: () => void;
  onOpenWeekReview: () => void;
};

export function MoreDrawer({ colors, pathname, onClose, onOpenWeekReview }: Props) {
  const { fontScale } = useWindowDimensions();
  const [slide] = useState(() => new Animated.Value(-maxDrawerWidth));
  const activeDestination = destinations.find(({ href }) => pathname === href || pathname.startsWith(href + '/'));
  const returnLabel = activeDestination ? `Return to ${activeDestination.label}` : 'Return to current screen';

  useEffect(() => {
    let active = true;

    async function open() {
      const reduceMotion = await AccessibilityInfo.isReduceMotionEnabled().catch(() => true);
      if (!active) return;
      if (reduceMotion) {
        slide.setValue(0);
      } else {
        Animated.timing(slide, { toValue: 0, duration: 200, useNativeDriver: Platform.OS !== 'web', isInteraction: false }).start();
      }
    }

    void open();
    return () => {
      active = false;
      slide.stopAnimation();
    };
  }, [slide]);

  function destination(label: string, navigate: () => void, selected = false, compact = false) {
    return (
      <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={() => {
        onClose();
        if (!selected) navigate();
      }} style={({ pressed }) => [styles.destination, compact && styles.secondaryDestination,
        { borderColor: colors.border, backgroundColor: pressed ? colors.currentDay : colors.background }]}>
        <Text style={[styles.destinationLabel, compact && styles.secondaryLabel,
          { color: colors.text, fontWeight: selected ? '700' : '400' }]}>{label}</Text>
        <Text accessible={false} aria-hidden style={[styles.chevron, { color: colors.text }]}>{selected ? '✓' : '›'}</Text>
      </Pressable>
    );
  }

  function renderDestination(item: typeof destinations[number], compact = false) {
    return destination(item.label, () => router.navigate(item.href), item === activeDestination, compact);
  }

  return (
    <Modal transparent onRequestClose={onClose} testID="more-drawer">
      <View style={styles.overlay}>
        <Pressable accessible={false} focusable={false} importantForAccessibility="no" testID="more-backdrop"
          onPress={onClose} style={[StyleSheet.absoluteFill, styles.backdrop]} />
        <Animated.View accessibilityViewIsModal onAccessibilityEscape={onClose} testID="more-drawer-panel"
          style={[styles.drawer, {
            width: fontScale > 1.15 ? '87%' : '78%',
            backgroundColor: colors.background,
            transform: [{ translateX: slide }],
          }]}>
          <SafeAreaView style={styles.safeArea}>
            <View style={styles.titleRow}>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>More</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close More" onPress={onClose}
                style={({ pressed }) => [styles.close, { backgroundColor: pressed ? colors.currentDay : colors.background }]}>
                <Text style={[styles.actionLabel, { color: colors.text }]}>Close</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.content}>
              {mainDestinations.map((item) => renderDestination(item))}
              {secondaryDestinations.map((item) => renderDestination(item, true))}
              {destination('Week review', onOpenWeekReview, false, true)}
              <Pressable accessibilityRole="button" accessibilityLabel={returnLabel} onPress={onClose}
                style={({ pressed }) => [styles.returnAction, { backgroundColor: pressed ? colors.currentDay : colors.background }]}>
                <Text style={[styles.actionLabel, { color: colors.text }]}>‹ {returnLabel}</Text>
              </Pressable>
            </ScrollView>
          </SafeAreaView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, flexDirection: 'row', direction: 'ltr' },
  backdrop: { backgroundColor: 'rgba(0, 0, 0, 0.44)' },
  drawer: { maxWidth: maxDrawerWidth },
  safeArea: { flex: 1 },
  content: { paddingHorizontal: layout.pageInset, paddingBottom: 20 },
  titleRow: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
    columnGap: 8, paddingHorizontal: layout.pageInset, paddingTop: 6, paddingBottom: 34,
  },
  title: { ...typography.title, flexShrink: 1 },
  close: {
    ...controls.target, maxWidth: '100%',
    alignItems: 'center', borderRadius: 8, paddingHorizontal: 6, marginLeft: 'auto',
  },
  actionLabel: { fontSize: 17 },
  destination: {
    minHeight: 73, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8, paddingLeft: 4, paddingRight: 12,
  },
  destinationLabel: { fontSize: 18, flexShrink: 1 },
  secondaryDestination: { minHeight: 48 },
  secondaryLabel: { fontSize: 16 },
  chevron: { fontSize: 20, textAlign: 'center', minWidth: 16 },
  returnAction: { ...controls.target, marginTop: 40, borderRadius: 8, paddingHorizontal: 4, paddingVertical: 8 },
});
