import { useContext, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { localDateKey } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localNutrition } from '../../storage/local-nutrition';
import { palettes } from '../../theme/palette';
import { RestoreContext } from '../backup/restore-context';
import { formatNutrient, normalizeMeal, nutrientLabels, readNutrients, type Meal, type MealEntry } from './meal';

type Editor = 'favorites' | 'known';

function Action({ label, onPress, primary = false, disabled, colors }: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled: boolean;
  colors: typeof palettes.ink;
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.action, { backgroundColor: primary ? colors.text : colors.surface, borderColor: colors.border }]}>
    <Text style={{ color: primary ? colors.background : colors.text }}>{label}</Text>
  </Pressable>;
}

export function NutritionScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const today = useToday();
  const dateKey = localDateKey(today);
  const { revision } = useContext(RestoreContext);
  const [refresh, setRefresh] = useState(0);
  const [meals, setMeals] = useState<MealEntry[]>([]);
  const [favorites, setFavorites] = useState<MealEntry[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [name, setName] = useState('');
  const [amounts, setAmounts] = useState(['', '', '', '']);
  const [favorite, setFavorite] = useState(false);
  const [error, setError] = useState('');
  const [loadedRequest, setLoadedRequest] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const [captureDate, setCaptureDate] = useState(dateKey);
  const request = `${dateKey}/${revision}/${refresh}`;
  const loading = request !== loadedRequest;

  useEffect(() => {
    let current = true;
    Promise.all([localNutrition.listMeals(dateKey), localNutrition.listFavorites()]).then(([logs, saved]) => {
      if (!current) return;
      setMeals(logs);
      setFavorites(saved);
    }).catch(() => {
      if (current) setError('Could not load meals.');
    }).finally(() => {
      if (current) setLoadedRequest(request);
    });
    return () => { current = false; };
  }, [dateKey, request]);

  function startLog() {
    setCaptureDate(dateKey);
    pending.current = null;
    setError('');
    setName('');
    setAmounts(['', '', '', '']);
    setFavorite(false);
    setEditor('favorites');
  }

  async function log(value: Meal, saveFavorite: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const meal = normalizeMeal(value);
      const day = captureDate;
      const key = JSON.stringify([day, meal, saveFavorite]);
      if (pending.current?.key !== key) pending.current = { key, id: await localNutrition.newId() };
      await localNutrition.log(pending.current.id, day, meal, saveFavorite);
      pending.current = null;
      setEditor(null);
      setRefresh((count) => count + 1);
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message : 'Could not save meal. Try again.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const actionProps = { colors, disabled: saving };

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Nutrition</Text>
    <Text style={{ color: colors.muted }}>{editor ? captureDate : dateKey}</Text>
    {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
    {editor === null && <>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Meals</Text>
        <Action {...actionProps} label="Log food" primary onPress={startLog} />
      </View>
      {loading ? <Text style={{ color: colors.muted }}>Loading meals…</Text>
        : meals.length === 0 ? <Text style={{ color: colors.muted }}>No meals logged for this day.</Text>
        : meals.map((meal) => <View key={meal.id} style={[styles.row, { borderColor: colors.border }]}>
          <Text style={[styles.headingText, { color: colors.text }]}>{meal.name}</Text>
          <Text style={{ color: colors.muted }}>{formatNutrient(meal.nutrients[0])} kcal · {formatNutrient(meal.nutrients[1])} g protein</Text>
        </View>)}
    </>}
    {editor === 'favorites' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Favorites</Text>
      {favorites.length === 0 && <Text style={{ color: colors.muted }}>No favorites saved.</Text>}
      {favorites.map((meal) => <View key={meal.id} style={styles.heading}>
        <Text style={[styles.favoriteName, { color: colors.text }]}>{meal.name}</Text>
        <Action {...actionProps} label={`Add ${meal.name}`} onPress={() => { void log(meal, false); }} />
      </View>)}
      <Action {...actionProps} label="Enter known totals" primary onPress={() => { setError(''); setEditor('known'); }} />
    </>}
    {editor === 'known' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Known totals</Text>
      <Text style={{ color: colors.text }}>Meal name</Text>
      <TextInput accessibilityLabel="Meal name" value={name} onChangeText={setName} maxLength={64} editable={!saving}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      {nutrientLabels.map((label, index) => <View key={label} style={styles.field}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={amounts[index]} keyboardType="decimal-pad" editable={!saving}
          onChangeText={(value) => setAmounts((previous) => previous.map((amount, position) => position === index ? value : amount))}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      </View>)}
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: favorite }} disabled={saving}
        onPress={() => setFavorite((saved) => !saved)} style={styles.toggle}>
        <Text style={{ color: colors.text }}>{favorite ? '☑' : '☐'} Save as favorite</Text>
      </Pressable>
      <Action {...actionProps} label="Log meal" primary onPress={() => { void log({ name, nutrients: readNutrients(amounts) }, favorite); }} />
    </>}
    {editor !== null && <Action {...actionProps} label="Cancel" onPress={() => { setError(''); setEditor(null); }} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { padding: 20, paddingBottom: 32, gap: 12 },
  title: { fontSize: 34, fontWeight: '700' },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headingText: { fontSize: 17, fontWeight: '600' },
  favoriteName: { flexShrink: 1 },
  row: { minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 3 },
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, borderWidth: 1, borderRadius: 22 },
  field: { gap: 5 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  toggle: { minHeight: 44, justifyContent: 'center' },
});
