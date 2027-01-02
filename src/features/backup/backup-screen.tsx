import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { controls, layout, typography } from '../../theme/foundations';
import { InvalidBackupError, RestoreRequiresCleanInstallationError } from '../../storage/backup';
import { exportLocalBackup, restoreLocalBackup } from '../../storage/local-backup';
import { checkCloudConnection, hasCloudConfig } from '../../storage/cloud-connection';
import { palettes } from '../../theme/palette';
import { PrivateSyncSettings } from './private-sync-settings';

type Operation = 'export' | 'restore' | 'connection';
type Feedback = { text: string; error?: boolean };

function removeTemporaryFile(file: File) {
  try {
    file.delete();
  } catch {
    // Cache eviction or a cleanup error should not change the operation's result.
  }
}

async function exportBackupFile() {
  if (!await isAvailableAsync()) {
    return { error: true, text: 'File sharing is unavailable. Try again on your iPhone.' };
  }
  const json = await exportLocalBackup();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = new File(Paths.cache, `Kengy-backup-${timestamp}.json`);
  file.create();
  try {
    await file.write(json);
    await shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
  } finally {
    removeTemporaryFile(file);
  }
}

async function chooseBackupFile() {
  const result = await getDocumentAsync({ copyToCacheDirectory: true });
  if (result.canceled) return null;

  const file = new File(result.assets[0].uri);
  try {
    return await file.text();
  } finally {
    removeTemporaryFile(file);
  }
}

export function BackupScreen({ onRestored }: { onRestored: () => void }) {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const [operation, setOperation] = useState<Operation | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const busy = useRef(false);

  async function run(next: Operation) {
    if (busy.current || cloudBusy) return;
    busy.current = true;
    setOperation(next);
    setFeedback(null);
    try {
      if (next === 'connection') {
        const connected = await checkCloudConnection();
        setFeedback(connected
          ? { text: 'Connected to Kengy. Your records are still stored locally.' }
          : { text: 'Could not reach Kengy. Check your connection and try again.', error: true });
      } else if (next === 'export') {
        setFeedback(await exportBackupFile() ?? null);
      } else {
        const json = await chooseBackupFile();
        if (json === null) {
          setFeedback({ text: 'Restore canceled.' });
          return;
        }
        await restoreLocalBackup(json);
        onRestored();
        setFeedback({ text: 'Backup restored. Your data is ready in Kengy.' });
      }
    } catch (error) {
      let text = next === 'export'
        ? 'Could not export the backup. Try again.'
        : 'Could not restore the backup. Check that the file is available in Files and try again.';
      if (error instanceof InvalidBackupError) {
        text = 'This file is not a supported Kengy backup. Choose a JSON file exported from Kengy.';
      } else if (error instanceof RestoreRequiresCleanInstallationError) {
        text = 'This installation already has data. Restore on a clean installation before making any changes.';
      }
      setFeedback({ text, error: true });
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }

  function action(label: string, pendingLabel: string, next: Operation) {
    const disabled = operation !== null || cloudBusy;
    return (
      <Pressable accessibilityRole="button" disabled={disabled} onPress={() => void run(next)}
        style={({ pressed }) => [styles.action, {
          backgroundColor: pressed ? colors.currentDay : colors.surface,
          borderColor: colors.border,
          opacity: disabled ? 0.65 : 1,
        }]}>
        <Text style={[styles.actionLabel, { color: colors.text }]}>
          {operation === next ? pendingLabel : label}
        </Text>
      </Pressable>
    );
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Backup</Text>
      {Platform.OS === 'ios' ? (
        <>
          <View style={[styles.section, { borderColor: colors.border }]}>
            <Text style={[styles.body, { color: colors.muted }]}>
              Export Habits, Planner, Nutrition, Money, Notes, and Reflection data as a JSON file. Choose Save to Files in the share sheet.
            </Text>
            {action('Export backup', 'Preparing backup…', 'export')}
          </View>
          <View style={[styles.section, { borderColor: colors.border }]}>
            <Text style={[styles.body, { color: colors.muted }]}>
              Restore a backup from Files on a clean installation before adding data.
            </Text>
            {action('Restore backup', 'Restoring backup…', 'restore')}
          </View>
        </>
      ) : (
        <Text style={[styles.body, { color: colors.muted }]}>Backup controls are available on iPhone and iPad.</Text>
      )}
      {hasCloudConfig() && action('Check cloud connection', 'Checking connection…', 'connection')}
      {feedback && (
        <Text accessibilityRole={feedback.error ? 'alert' : undefined} style={[styles.body, { color: colors.text }]}>
          {feedback.text}
        </Text>
      )}
      {hasCloudConfig() && <PrivateSyncSettings disabled={operation !== null} onBusyChange={setCloudBusy} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: layout.pageInset, paddingTop: 16, paddingBottom: 24, gap: 20 },
  title: typography.title,
  section: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  body: { fontSize: 16, lineHeight: 23 },
  action: { ...controls.target, alignSelf: 'flex-start', borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 8 },
  actionLabel: { fontSize: 16, fontWeight: '600' },
});
