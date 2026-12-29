import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { palettes } from '../../theme/palette';

const drawerWidth = 330;

type Props = {
  colors: typeof palettes.ink;
  onClose: () => void;
  onOpenWeekReview: () => void;
};

export function MoreDrawer({ colors, onClose, onOpenWeekReview }: Props) {
  const [slide] = useState(() => new Animated.Value(-drawerWidth));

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

  function destination(label: string, navigate: () => void) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => {
        onClose();
        navigate();
      }} style={({ pressed }) => [styles.destination, { borderColor: colors.border, backgroundColor: pressed ? colors.currentDay : colors.surface }]}>
        <Text style={[styles.destinationLabel, { color: colors.text }]}>{label}</Text>
        <Text accessible={false} aria-hidden style={[styles.chevron, { color: colors.muted }]}>›</Text>
      </Pressable>
    );
  }

  return (
    <Modal transparent onRequestClose={onClose} testID="more-drawer">
      <View style={styles.overlay}>
        <Pressable accessible={false} focusable={false} importantForAccessibility="no" testID="more-backdrop"
          onPress={onClose} style={[StyleSheet.absoluteFill, styles.backdrop]} />
        <Animated.View accessibilityViewIsModal onAccessibilityEscape={onClose} testID="more-drawer-panel"
          style={[styles.drawer, { backgroundColor: colors.surface, transform: [{ translateX: slide }] }]}>
          <SafeAreaView style={styles.safeArea}>
            <ScrollView contentContainerStyle={styles.content}>
              <View style={styles.titleRow}>
                <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>More</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close More" onPress={onClose}
                  style={({ pressed }) => [styles.close, { backgroundColor: pressed ? colors.currentDay : colors.surface }]}>
                  <Text style={[styles.closeLabel, { color: colors.text }]}>Close</Text>
                </Pressable>
              </View>
              {destination('Notes', () => router.navigate('/notes'))}
              {destination('Reflection', () => router.navigate('/reflection'))}
              {destination('Week review', onOpenWeekReview)}
              {destination('Backup', () => router.navigate('/backup'))}
            </ScrollView>
          </SafeAreaView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, flexDirection: 'row', direction: 'ltr' },
  backdrop: { backgroundColor: 'rgba(0, 0, 0, 0.42)' },
  drawer: { width: '85%', maxWidth: drawerWidth },
  safeArea: { flex: 1 },
  content: { padding: 20 },
  titleRow: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 16,
  },
  title: { fontSize: 30, fontWeight: '700', flexShrink: 1 },
  close: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 8, paddingHorizontal: 10 },
  closeLabel: { fontSize: 15, fontWeight: '600' },
  destination: {
    minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8,
  },
  destinationLabel: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  chevron: { fontSize: 24 },
});
