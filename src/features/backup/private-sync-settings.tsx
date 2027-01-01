import { useContext, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { localPrivateSync } from '../../storage/local-private-sync';
import { SyncBindingError, SyncConflictChangedError, SyncDraftOpenError, type SyncConflict, type SyncSection } from '../../storage/private-sync';
import { CloudSignInError, signInPrivateSync, type PrivateSyncSession } from '../../storage/supabase-private-sync';
import { palettes } from '../../theme/palette';
import { RestoreContext } from './restore-context';

const sectionLabels: Record<SyncSection, string> = {
  habits: 'Habits', planner: 'Planner', notes: 'Notes',
  nutrition: 'Nutrition', money: 'Money', reflections: 'Reflection',
};

type Feedback = { text: string; error?: boolean };
type Resolution = { conflict: SyncConflict; keep: 'device' | 'cloud' };

function formatPayload(payload: string) {
  try {
    return JSON.stringify(JSON.parse(payload), null, 2);
  } catch {
    return payload;
  }
}

function SyncButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.action, {
        backgroundColor: pressed ? colors.currentDay : colors.surface,
        borderColor: colors.border,
        opacity: disabled ? 0.65 : 1,
      }]}>
      <Text style={[styles.actionLabel, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export function PrivateSyncSettings({ disabled, onBusyChange }: {
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const { beforeSyncApply, onSynced, setSyncBlocking } = useContext(RestoreContext);
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<PrivateSyncSession | null>(null);
  const [status, setStatus] = useState<Awaited<ReturnType<typeof localPrivateSync.status>> | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<SyncSection | null>(null);
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const running = useRef(false);
  const locked = disabled || operation !== null;

  useEffect(() => {
    let mounted = true;
    void localPrivateSync.status().then((status) => {
      if (mounted) setStatus(status);
    }).catch(() => {
      if (mounted) setFeedback({ text: 'Could not read sync settings. Try reopening Backup.', error: true });
    });
    return () => { mounted = false; };
  }, []);

  async function run(label: string, work: () => Promise<Feedback>, canReplaceLocal = false) {
    if (running.current || disabled) return;
    running.current = true;
    if (canReplaceLocal) setSyncBlocking(true);
    onBusyChange(true);
    setOperation(label);
    setFeedback(null);
    try {
      setFeedback(await work());
    } catch (error) {
      const known = error instanceof CloudSignInError || error instanceof SyncBindingError
        || error instanceof SyncConflictChangedError || error instanceof SyncDraftOpenError;
      setFeedback({
        error: true,
        text: known ? error.message : 'Could not finish cloud sync. Changes remain on this device. Try again.',
      });
    } finally {
      try {
        setStatus(await localPrivateSync.status());
      } catch {
        setFeedback({ text: 'Could not read sync settings. Try reopening Backup.', error: true });
      }
      running.current = false;
      if (canReplaceLocal) setSyncBlocking(false);
      onBusyChange(false);
      setOperation(null);
    }
  }

  const body = [styles.body, { color: colors.muted }];
  const input = [styles.input, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }];

  return (
    <View style={[styles.section, styles.syncSection, { borderColor: colors.border }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Private cloud sync</Text>
      <Text style={body}>Sync Habits, Planner, Nutrition, Money, Notes, and Reflection with your private owner account. Tap Sync now whenever you want to exchange changes.</Text>
      {!session ? (
        <>
          <Text style={body}>Owner email</Text>
          <TextInput accessibilityLabel="Owner email" autoCapitalize="none" autoCorrect={false} autoComplete="email"
            editable={!locked} keyboardType="email-address" value={email} onChangeText={setEmail} style={input} />
          <Text style={body}>Owner password</Text>
          <TextInput accessibilityLabel="Owner password" autoCapitalize="none" autoCorrect={false} autoComplete="current-password"
            editable={!locked} secureTextEntry value={password} onChangeText={setPassword} style={input} />
          <SyncButton label="Sign in to private sync" disabled={locked || !email.trim() || !password}
            onPress={() => void run('Signing in…', async () => {
            setPassword('');
            setSession(await signInPrivateSync(email.trim(), password));
            return { text: 'Signed in to the private owner account.' };
          })} />
        </>
      ) : (
        <>
          <Text style={body}>{status?.enabled ? 'Sync is enabled on this device.' : 'Sync is off on this device.'}</Text>
          {status?.enabled ? (
            <>
              <SyncButton label="Sync now" disabled={locked} onPress={() => void run('Syncing…', async () => {
                await localPrivateSync.sync(session, onSynced, beforeSyncApply);
                const { conflicts } = await localPrivateSync.status();
                return { text: conflicts.length ? 'Review the conflicting versions below.' : 'Cloud sync finished.' };
              }, true)} />
              <SyncButton label="Pause sync" disabled={locked} onPress={() => void run('Pausing sync…', async () => {
                await localPrivateSync.setEnabled(session, false);
                return { text: 'Cloud sync paused.' };
              })} />
            </>
          ) : <SyncButton label="Enable private sync" disabled={locked || status === null} onPress={() => void run('Enabling sync…', async () => {
            await localPrivateSync.setEnabled(session, true);
            return { text: 'Private sync enabled. Tap Sync now to exchange changes.' };
          })} />}
          <SyncButton label="Sign out" disabled={locked} onPress={() => void run('Signing out…', async () => {
            setSession(null);
            setEmail('');
            setReviewed(null);
            setResolution(null);
            const complete = await session.signOut();
            return complete
              ? { text: 'Signed out.' }
              : { text: 'Signed out on this device. The server could not confirm sign-out.', error: true };
          })} />
        </>
      )}
      {!!session && !!status?.enabled && status.conflicts.map((conflict) => {
        const label = sectionLabels[conflict.section];
        const expanded = reviewed === conflict.section;
        const confirming = resolution?.conflict.section === conflict.section ? resolution : null;
        return (
          <View key={conflict.section} style={[styles.section, styles.conflict, { borderColor: colors.border }]}>
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{label} conflict</Text>
            <SyncButton label={expanded ? `Hide ${label} versions` : `Review ${label} versions`} disabled={locked} onPress={() => {
              setReviewed(expanded ? null : conflict.section);
              setResolution(null);
            }} />
            {expanded && (
              <>
                <Text style={body}>Device version</Text>
                <ScrollView nestedScrollEnabled style={styles.preview}>
                  <Text selectable style={body}>{formatPayload(conflict.device)}</Text>
                </ScrollView>
                <Text style={body}>Cloud version</Text>
                <ScrollView nestedScrollEnabled style={styles.preview}>
                  <Text selectable style={body}>{formatPayload(conflict.cloud.payload)}</Text>
                </ScrollView>
                {confirming && (
                  <Text style={body}>{confirming.keep === 'device'
                    ? `The next sync will replace the cloud version of ${label} with this device’s version.`
                    : `This will replace ${label} data on this device with the cloud version.`}</Text>
                )}
                {confirming ? (
                  <>
                    <SyncButton label="Cancel" disabled={locked} onPress={() => setResolution(null)} />
                    <SyncButton label="Confirm version" disabled={locked} onPress={() => void run('Saving choice…', async () => {
                      setResolution(null);
                      await localPrivateSync.resolve(session, confirming.conflict, confirming.keep, onSynced, beforeSyncApply);
                      setReviewed(null);
                      return { text: confirming.keep === 'device' ? 'Device version queued. Tap Sync now to upload it.' : 'Cloud version saved on this device.' };
                    }, confirming.keep === 'cloud')} />
                  </>
                ) : (
                  <>
                    <SyncButton label="Keep device version" disabled={locked} onPress={() => setResolution({ conflict, keep: 'device' })} />
                    <SyncButton label="Keep cloud version" disabled={locked} onPress={() => setResolution({ conflict, keep: 'cloud' })} />
                  </>
                )}
              </>
            )}
          </View>
        );
      })}
      {operation && <Text accessibilityLiveRegion="polite" style={body}>{operation}</Text>}
      {feedback && <Text accessibilityRole={feedback.error ? 'alert' : undefined} accessibilityLiveRegion="polite" style={body}>{feedback.text}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  syncSection: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  heading: { fontSize: 20, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 23 },
  input: { minHeight: 44, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, fontSize: 16 },
  action: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 8 },
  actionLabel: { fontSize: 16, fontWeight: '600' },
  conflict: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 12 },
  preview: { maxHeight: 180 },
});
