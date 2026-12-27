import { Tabs } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { StyleSheet, Text, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RestoreContext } from '../features/backup/restore-context';
import { palettes } from '../theme/palette';

export default function RootLayout() {
  const dark = useColorScheme() === 'dark';
  const colors = dark ? palettes.graphite : palettes.ink;
  const navigationTheme = dark ? DarkTheme : DefaultTheme;
  const [revision, setRevision] = useState(0);

  function onRestored() {
    setRevision((value) => value + 1);
  }

  return (
    <ThemeProvider value={{
      ...navigationTheme,
      colors: {
        ...navigationTheme.colors,
        background: colors.background,
        card: colors.surface,
        border: colors.border,
        primary: colors.text,
        text: colors.text,
      },
    }}>
      <RestoreContext.Provider value={{ revision, onRestored }}>
        <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: colors.background }]}>
          <StatusBar style={dark ? 'light' : 'dark'} />
          <Tabs screenOptions={{
            headerShown: false,
            tabBarActiveTintColor: colors.text,
            tabBarInactiveTintColor: colors.muted,
            tabBarActiveBackgroundColor: colors.currentDay,
            tabBarIcon: () => null,
            tabBarIconStyle: styles.hiddenIcon,
            tabBarLabelPosition: 'beside-icon',
            tabBarLabel: ({ children, color, focused }) => (
              <Text style={[styles.tabLabel, { color, fontWeight: focused ? '700' : '500' }]}>{children}</Text>
            ),
          }}>
            <Tabs.Screen name="index" options={{ title: 'Habits', tabBarAccessibilityLabel: 'Habits' }} />
            <Tabs.Screen name="planner" options={{ title: 'Planner', tabBarAccessibilityLabel: 'Planner' }} />
            <Tabs.Screen name="backup" options={{ title: 'Backup', tabBarAccessibilityLabel: 'Backup' }} />
          </Tabs>
        </SafeAreaView>
      </RestoreContext.Provider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  hiddenIcon: { display: 'none' },
  tabLabel: { fontSize: 15, textAlign: 'center' },
});
