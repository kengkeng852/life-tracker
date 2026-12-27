import { useFocusEffect } from 'expo-router';
import { useCallback, useContext, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { localNutrition } from '../../storage/local-nutrition';
import { localCheckIns } from '../../storage/localCheckIns';
import { palettes } from '../../theme/palette';
import { RestoreContext } from '../backup/restore-context';
import { liftingId } from '../habits/lifting';
import {
  formatNutrient, normalizeIngredient, normalizeMeal, nutrientLabels, readDecimal, readNutrients, recipeNutrients, sumNutrients, weighIngredient,
  type Meal, type MealEntry, type RecipePart, type SavedIngredient,
} from './meal';
import { NutritionSummary } from './nutrition-summary';
import { defaultTargets, type NutritionTargets } from './targets';

type Editor = 'favorites' | 'known' | 'ingredient' | 'recipe' | 'targets' | 'date';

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
  const todayKey = localDateKey(today);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const dateKey = selectedDay ?? todayKey;
  const { revision } = useContext(RestoreContext);
  const [refresh, setRefresh] = useState(0);
  const [meals, setMeals] = useState<MealEntry[]>([]);
  const [favorites, setFavorites] = useState<MealEntry[]>([]);
  const [ingredients, setIngredients] = useState<SavedIngredient[]>([]);
  const [targets, setTargets] = useState(defaultTargets);
  const [workout, setWorkout] = useState<'planned' | 'completed' | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [name, setName] = useState('');
  const [amounts, setAmounts] = useState(['', '', '', '']);
  const [favorite, setFavorite] = useState(false);
  const [reference, setReference] = useState('100');
  const [ingredientReturn, setIngredientReturn] = useState<'favorites' | 'recipe'>('favorites');
  const [recipeName, setRecipeName] = useState('');
  const [parts, setParts] = useState<RecipePart[]>([]);
  const [ingredientId, setIngredientId] = useState('');
  const [grams, setGrams] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [targetDraft, setTargetDraft] = useState({ rest: [''], workout: [''] });
  const [error, setError] = useState('');
  const [loadedRequest, setLoadedRequest] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const [captureDate, setCaptureDate] = useState(dateKey);
  const request = `${dateKey}/${revision}/${refresh}`;
  const loading = request !== loadedRequest;
  const chosenIngredient = ingredients.find((ingredient) => ingredient.id === ingredientId) ?? ingredients[0];

  useFocusEffect(useCallback(() => {
    let current = true;
    Promise.all([
      localNutrition.listMeals(dateKey), localNutrition.listFavorites(), localNutrition.listIngredients(), localNutrition.readTargets(),
      localNutrition.listPlans(dateKey), localCheckIns.load(),
    ]).then(([logs, saved, pantry, savedTargets, plans, checkInState]) => {
        if (!current) return;
        setMeals(logs);
        setFavorites(saved);
        setIngredients(pantry);
        setTargets(savedTargets);
        setWorkout(checkInState.checkIns.get(dateKey)?.has(liftingId) ? 'completed' : plans.length ? 'planned' : null);
    }).catch(() => {
      if (!current) return;
      setMeals([]);
      setFavorites([]);
      setIngredients([]);
      setError('Could not load Nutrition.');
    }).finally(() => {
      if (current) setLoadedRequest(request);
    });
    return () => { current = false; };
  }, [dateKey, request]));

  function startLog() {
    setCaptureDate(dateKey);
    pending.current = null;
    setError('');
    setName('');
    setAmounts(['', '', '', '']);
    setFavorite(false);
    setEditor('favorites');
  }

  async function submit(write: () => Promise<void>, next: Editor | null, failureText: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      await write();
      pending.current = null;
      setEditor(next);
      setRefresh((count) => count + 1);
    } catch (failure) {
      setError(failure instanceof RangeError ? failure.message : failureText);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function idFor(key: string) {
    if (pending.current?.key !== key) pending.current = { key, id: await localNutrition.newId() };
    return pending.current.id;
  }

  function log(value: Meal, saveFavorite: boolean) {
    return submit(async () => {
      const meal = normalizeMeal(value);
      const id = await idFor(JSON.stringify([captureDate, meal, saveFavorite]));
      await localNutrition.log(id, captureDate, meal, saveFavorite);
    }, null, 'Could not save meal. Try again.');
  }

  function saveIngredient() {
    return submit(async () => {
      const ingredient = normalizeIngredient({ name, nutrients: readNutrients(amounts), referenceGrams: readDecimal(reference) });
      const id = await idFor(JSON.stringify(['ingredient', ingredient]));
      await localNutrition.saveIngredient(id, ingredient);
      setIngredientId(id);
    }, ingredientReturn, 'Could not save ingredient. Try again.');
  }

  function openFoodForm(form: 'known' | 'ingredient', returnTo: 'favorites' | 'recipe' = 'favorites') {
    setName('');
    setAmounts(['', '', '', '']);
    setReference('100');
    setFavorite(false);
    setError('');
    setIngredientReturn(returnTo);
    setEditor(form);
  }

  function startRecipe() {
    setRecipeName('');
    setParts([]);
    setGrams('');
    setIngredientId('');
    setError('');
    setEditor('recipe');
  }

  function addRecipePart() {
    if (!chosenIngredient) return;
    const part = { ...normalizeIngredient(chosenIngredient), grams: readDecimal(grams) };
    try {
      weighIngredient(part, part.grams);
      setParts([...parts, part]);
      setGrams('');
      setError('');
    } catch (failure) {
      if (failure instanceof RangeError) setError(failure.message);
    }
  }

  function viewDate(key: string) {
    if (!parseLocalDate(key)) {
      setError('Enter a date in YYYY-MM-DD format.');
      return;
    }
    setSelectedDay(key === todayKey ? null : key);
    setError('');
    setEditor(null);
  }

  function moveDay(offset: number) {
    const date = parseLocalDate(dateKey);
    if (date) viewDate(localDateKey(shiftLocalDay(date, offset)));
  }

  function openTargets() {
    setTargetDraft({ rest: targets.rest.map(String), workout: targets.workout.map(String) });
    setError('');
    setEditor('targets');
  }

  function saveTargets() {
    const next: NutritionTargets = { rest: readNutrients(targetDraft.rest), workout: readNutrients(targetDraft.workout) };
    void submit(() => localNutrition.saveTargets(next), null, 'Could not save targets. Try again.');
  }

  const recipeTotals = recipeNutrients(parts);
  const actionProps = { colors, disabled: saving };

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Nutrition</Text>
      {editor === null && <Action {...actionProps} disabled={loading} label="Targets" onPress={openTargets} />}
    </View>
    {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
    {editor === null && <>
      <View style={styles.heading}>
        <Action {...actionProps} label="Previous day" onPress={() => moveDay(-1)} />
        <Action {...actionProps} label={dateKey === todayKey ? 'Today' : dateKey} onPress={() => {
          setDateInput(dateKey);
          setError('');
          setEditor('date');
        }} />
        <Action {...actionProps} disabled={dateKey >= todayKey} label="Next day" onPress={() => moveDay(1)} />
      </View>
      {!loading && error === '' && <NutritionSummary colors={colors} eaten={sumNutrients(meals.map((meal) => meal.nutrients))} targets={targets} workout={workout} />}
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Meals</Text>
        <Action {...actionProps} disabled={loading || dateKey > todayKey} label="Log food" primary onPress={startLog} />
      </View>
      {loading ? <Text style={{ color: colors.muted }}>Loading meals…</Text>
        : meals.length === 0 ? <Text style={{ color: colors.muted }}>No meals logged for this day.</Text>
        : meals.map((meal) => <View key={meal.id} style={[styles.row, { borderColor: colors.border }]}>
          <Text style={[styles.headingText, { color: colors.text }]}>{meal.name}</Text>
          <Text style={{ color: colors.muted }}>{formatNutrient(meal.nutrients[0])} kcal · {formatNutrient(meal.nutrients[1])} g protein</Text>
        </View>)}
    </>}
    {editor === 'date' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Choose a date</Text>
      <Text style={{ color: colors.text }}>Log date (YYYY-MM-DD)</Text>
      <TextInput accessibilityLabel="Log date" value={dateInput} onChangeText={setDateInput} autoCapitalize="none" maxLength={10}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      <View style={styles.heading}>
        <Action {...actionProps} label="Today" onPress={() => viewDate(todayKey)} />
        <Action {...actionProps} label="View day" primary onPress={() => viewDate(dateInput.trim())} />
      </View>
    </>}
    {editor === 'targets' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Daily targets</Text>
      {(['rest', 'workout'] as const).map((mode) => {
        const day = mode === 'rest' ? 'Rest' : 'Workout';
        return <View key={mode} style={styles.field}>
          <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>{day} day</Text>
          {nutrientLabels.map((label, index) => <View key={label} style={styles.field}>
            <Text style={{ color: colors.text }}>{label}</Text>
            <TextInput accessibilityLabel={`${day} ${label}`} value={targetDraft[mode][index]} keyboardType="decimal-pad" editable={!saving}
              onChangeText={(value) => setTargetDraft((draft) => ({ ...draft, [mode]: draft[mode].map((amount, position) => position === index ? value : amount) }))}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
          </View>)}
        </View>;
      })}
      <Action {...actionProps} label="Save targets" primary onPress={saveTargets} />
    </>}
    {editor === 'favorites' && <>
      <Text style={{ color: colors.muted }}>{captureDate}</Text>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Favorites</Text>
      {favorites.length === 0 && <Text style={{ color: colors.muted }}>No favorites saved.</Text>}
      {favorites.map((meal) => <View key={meal.id} style={styles.heading}>
        <Text style={[styles.favoriteName, { color: colors.text }]}>{meal.name}</Text>
        <Action {...actionProps} label={`Add ${meal.name}`} onPress={() => { void log(meal, false); }} />
      </View>)}
      <Action {...actionProps} label="Enter known totals" primary onPress={() => openFoodForm('known')} />
      <Action {...actionProps} label="Build from ingredients" onPress={startRecipe} />
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Ingredients</Text>
      {ingredients.map((item) => <Text key={item.id} style={{ color: colors.text }}>
        {item.name} · {formatNutrient(item.referenceGrams)} g reference
      </Text>)}
      <Action {...actionProps} label="Create ingredient" onPress={() => openFoodForm('ingredient')} />
    </>}
    {editor === 'recipe' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Build a recipe</Text>
      <Text style={{ color: colors.text }}>Recipe name</Text>
      <TextInput accessibilityLabel="Recipe name" value={recipeName} onChangeText={setRecipeName} maxLength={64} editable={!saving}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      {parts.map((part, index) => <View key={index} style={styles.heading}>
        <Text style={{ color: colors.text }}>{part.name} · {formatNutrient(part.grams)} g</Text>
        <Action {...actionProps} label={`Remove ${part.name}`} onPress={() => setParts((items) => items.filter((_, position) => position !== index))} />
      </View>)}
      <Text style={[styles.headingText, { color: colors.text }]}>Choose an ingredient</Text>
      {ingredients.map((item) => <Pressable accessibilityRole="radio" accessibilityState={{ checked: chosenIngredient?.id === item.id }}
        disabled={saving} key={item.id} style={styles.toggle} onPress={() => setIngredientId(item.id)}>
        <Text style={{ color: colors.text }}>{chosenIngredient?.id === item.id ? '◉' : '○'} {item.name}</Text>
      </Pressable>)}
      <Text style={{ color: colors.text }}>Amount (g)</Text>
      <TextInput accessibilityLabel="Amount (g)" value={grams} onChangeText={setGrams} keyboardType="decimal-pad" editable={!saving && Boolean(chosenIngredient)}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      <Action {...actionProps} disabled={saving || !chosenIngredient} label="Add to recipe" onPress={addRecipePart} />
      <Action {...actionProps} label="Create ingredient" onPress={() => openFoodForm('ingredient', 'recipe')} />
      <Text style={{ color: colors.text }}>
        {formatNutrient(recipeTotals[0])} kcal · {formatNutrient(recipeTotals[1])} g protein · {formatNutrient(recipeTotals[2])} g carbs · {formatNutrient(recipeTotals[3])} g fat
      </Text>
      <Action {...actionProps} disabled={saving || parts.length === 0} label="Save favorite and log" primary
        onPress={() => { void log({ name: recipeName, nutrients: recipeTotals, parts }, true); }} />
    </>}
    {(editor === 'known' || editor === 'ingredient') && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>{editor === 'known' ? 'Known totals' : 'New ingredient'}</Text>
      <Text style={{ color: colors.text }}>{editor === 'known' ? 'Meal name' : 'Ingredient name'}</Text>
      <TextInput accessibilityLabel={editor === 'known' ? 'Meal name' : 'Ingredient name'} value={name} onChangeText={setName} maxLength={64} editable={!saving}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      {editor === 'ingredient' && <View style={styles.field}>
        <Text style={{ color: colors.text }}>Reference weight (g)</Text>
        <TextInput accessibilityLabel="Reference weight (g)" value={reference} onChangeText={setReference} keyboardType="decimal-pad" editable={!saving}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
        <Text style={{ color: colors.muted }}>Enter nutrients for that weight.</Text>
      </View>}
      {nutrientLabels.map((label, index) => <View key={label} style={styles.field}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={amounts[index]} keyboardType="decimal-pad" editable={!saving}
          onChangeText={(value) => setAmounts((previous) => previous.map((amount, position) => position === index ? value : amount))}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      </View>)}
      {editor === 'known' ? <>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: favorite }} disabled={saving}
        onPress={() => setFavorite((saved) => !saved)} style={styles.toggle}>
        <Text style={{ color: colors.text }}>{favorite ? '☑' : '☐'} Save as favorite</Text>
        </Pressable>
        <Action {...actionProps} label="Log meal" primary onPress={() => { void log({ name, nutrients: readNutrients(amounts) }, favorite); }} />
      </> : <Action {...actionProps} label="Save ingredient" primary onPress={() => { void saveIngredient(); }} />}
    </>}
    {editor !== null && <Action {...actionProps} label="Cancel" onPress={() => {
      setError('');
      setEditor(editor === 'ingredient' ? ingredientReturn : null);
    }} />}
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
