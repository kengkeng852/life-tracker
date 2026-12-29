import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';

import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { configuredNutritionPresets, localNutrition } from '../../storage/local-nutrition';
import { localCheckIns } from '../../storage/localCheckIns';
import { NutritionNameConflictError } from '../../storage/nutrition-storage';
import { palettes } from '../../theme/palette';
import { useStorageRevision, useSyncEdit } from '../backup/restore-context';
import { MaintenanceEstimator } from './maintenance-estimator';
import {
  formatNutrient, normalizeIngredient, normalizeMeal, nutrientLabels, readDecimal, readNutrients, recipeNutrients, sourceAfterEdit, sumNutrients, weighIngredient,
  type Meal, type MealEntry, type RecipePart, type SavedIngredient,
} from './meal';
import { Action, nutritionActionStyle } from './nutrition-action';
import { NutritionSummary } from './nutrition-summary';
import { defaultTargets, nutritionModeLabels, nutritionModes, type DayTarget, type NutritionMode, type NutritionTargets } from './targets';
import { FoodSourceNote, ThaiFoodPicker } from './thai-food-picker';
import { type CatalogMeal } from './thai-foods';

type Editor = 'favorites' | 'catalog' | 'known' | 'ingredient' | 'recipe' | 'targets' | 'estimate' | 'date' | 'details' | 'edit' | 'delete';
type CreateDestination =
  | { subject: 'meal'; dateKey: string; next: null }
  | { subject: 'ingredient'; next: 'favorites' | 'recipe' };
type PendingCreate = CreateDestination & { write: () => Promise<void> };
type DatedMode = { dateKey: string; mode: NutritionMode };

function draftFor(targets: NutritionTargets) {
  return { rest: targets.rest.map(String), weights: targets.weights.map(String), cardio: targets.cardio.map(String) };
}

function readTargetDraft(draft: ReturnType<typeof draftFor>): NutritionTargets {
  return { rest: readNutrients(draft.rest), weights: readNutrients(draft.weights), cardio: readNutrients(draft.cardio) };
}

function mealAmounts(meal: Meal) {
  return meal.nutrients.map((value) => meal.source
    ? value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 4 }) : String(value));
}

function readMealAmounts(amounts: string[], original: Meal | null) {
  const nutrients = readNutrients(amounts);
  if (original) {
    // Retain original precision for fields left at their displayed value.
    mealAmounts(original).forEach((value, index) => { if (amounts[index] === value) nutrients[index] = original.nutrients[index]; });
  }
  return nutrients;
}

export function NutritionScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const today = useToday();
  const todayKey = localDateKey(today);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const dateKey = selectedDay ?? todayKey;
  const restoreRevision = useStorageRevision();
  const dataRevision = useStorageRevision('nutrition', 'habits');
  const [refresh, setRefresh] = useState(0);
  const [meals, setMeals] = useState<MealEntry[]>([]);
  const [favorites, setFavorites] = useState<MealEntry[]>([]);
  const [ingredients, setIngredients] = useState<SavedIngredient[]>([]);
  const [targets, setTargets] = useState(defaultTargets);
  const [dayTarget, setDayTarget] = useState<DayTarget>({ mode: 'rest', target: defaultTargets.rest });
  const [workout, setWorkout] = useState<'planned' | 'completed' | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [name, setName] = useState('');
  const [amounts, setAmounts] = useState(['', '', '', '']);
  const [favorite, setFavorite] = useState(false);
  const [reference, setReference] = useState('100');
  const [ingredientReturn, setIngredientReturn] = useState<'favorites' | 'recipe'>('favorites');
  const [recipeName, setRecipeName] = useState('');
  const [favoriteQuery, setFavoriteQuery] = useState('');
  const [catalogDraft, setCatalogDraft] = useState<CatalogMeal | null>(null);
  const [entry, setEntry] = useState<MealEntry | null>(null);
  const [parts, setParts] = useState<RecipePart[]>([]);
  const [ingredientId, setIngredientId] = useState('');
  const [grams, setGrams] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [targetDraft, setTargetDraft] = useState(() => draftFor(defaultTargets));
  const [reviewingPresets, setReviewingPresets] = useState<'local' | 'estimate' | null>(null);
  const [error, setError] = useState<string | { dateKey: string; message: string }>('');
  const [loadError, setLoadError] = useState(false);
  const [loadedRequest, setLoadedRequest] = useState('');
  const [saving, setSaving] = useState(false);
  const [retryingCreate, setRetryingCreate] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<PendingCreate | null>(null);
  const unconfirmedMode = useRef<DatedMode | null>(null);
  const [captureDate, setCaptureDate] = useState(dateKey);
  useSyncEdit('nutrition', editor !== null || saving || retryingCreate);
  const request = `${dateKey}/${dataRevision}/${refresh}`;
  const loading = request !== loadedRequest;
  const chosenIngredient = ingredients.find((ingredient) => ingredient.id === ingredientId) ?? ingredients[0];

  useFocusEffect(useCallback(() => {
    let current = true;
    Promise.all([
      localNutrition.listMeals(dateKey), localNutrition.listFavorites(), localNutrition.listIngredients(), localNutrition.readPlanning(dateKey),
      localNutrition.listPlans(dateKey).catch(() => []), localCheckIns.completedLifting(dateKey).catch(() => null),
    ]).then(([logs, saved, pantry, planning, plans, completed]) => {
      if (!current) return;
      setMeals(logs);
      setFavorites(saved);
      setIngredients(pantry);
      setTargets(planning.targets);
      setDayTarget(planning.day);
      setWorkout(completed?.has(dateKey) ? 'completed' : plans.length ? 'planned' : null);
      const attemptedMode = unconfirmedMode.current;
      if (attemptedMode?.dateKey === dateKey) {
        unconfirmedMode.current = null;
        if (planning.savedMode !== attemptedMode.mode) {
          setError({ dateKey, message: 'Could not save nutrition mode. Try again.' });
        }
      }
      setLoadError(false);
    }).catch(() => {
      if (!current) return;
      setMeals([]);
      setFavorites([]);
      setIngredients([]);
      setLoadError(true);
    }).finally(() => {
      if (current) setLoadedRequest(request);
    });
    return () => { current = false; };
  }, [dateKey, request]));

  function startLog() {
    setCaptureDate(dateKey);
    setError('');
    setName('');
    setAmounts(['', '', '', '']);
    setFavorite(false);
    setFavoriteQuery('');
    setCatalogDraft(null);
    setEditor('favorites');
  }

  function selectCreatedMealDate(create: PendingCreate | null) {
    if (create?.subject === 'meal') {
      setSelectedDay(create.dateKey === localDateKey(new Date()) ? null : create.dateKey);
    }
  }

  async function submit(write: () => Promise<void>, next: Editor | null, onFailure: string | (() => void)) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      await write();
      selectCreatedMealDate(pending.current);
      pending.current = null;
      setRetryingCreate(false);
      setEditor(next);
      setRefresh((count) => count + 1);
    } catch (failure) {
      if (pending.current && !(failure instanceof NutritionNameConflictError)) {
        setError(`Could not confirm this ${pending.current.subject} was saved. Retry save or cancel to review your data.`);
      } else {
        pending.current = null;
        if (typeof onFailure === 'function') onFailure();
        else setError(failure instanceof RangeError ? failure.message : onFailure);
      }
      setRetryingCreate(pending.current !== null);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function create(destination: CreateDestination, persist: (id: string) => Promise<void>) {
    const id = await localNutrition.newId();
    const write = () => persist(id);
    // An unacknowledged create may have committed. Keep the ID and original values together for Retry.
    pending.current = { ...destination, write };
    await write();
  }

  function log(value: Meal, saveFavorite: boolean) {
    return submit(async () => {
      const meal = normalizeMeal(value);
      await create({ subject: 'meal', dateKey: captureDate, next: null }, (id) => localNutrition.log(id, captureDate, meal, saveFavorite));
    }, null, 'Could not save meal. Try again.');
  }

  function saveIngredient() {
    return submit(async () => {
      const ingredient = normalizeIngredient({ name, nutrients: readNutrients(amounts), referenceGrams: readDecimal(reference) });
      await create({ subject: 'ingredient', next: ingredientReturn }, async (id) => {
        await localNutrition.saveIngredient(id, ingredient);
        setIngredientId(id);
      });
    }, ingredientReturn, 'Could not save ingredient. Try again.');
  }

  function openFoodForm(form: 'known' | 'ingredient', returnTo: 'favorites' | 'recipe' = 'favorites') {
    setName('');
    setAmounts(['', '', '', '']);
    setReference('100');
    setFavorite(false);
    setCatalogDraft(null);
    setError('');
    setIngredientReturn(returnTo);
    setEditor(form);
  }

  function reviewCatalogMeal(meal: CatalogMeal) {
    setCatalogDraft(meal);
    setName(meal.name);
    setAmounts(mealAmounts(meal));
    setFavorite(false);
    setError('');
    setEditor('known');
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
    setTargetDraft(draftFor(targets));
    setReviewingPresets(null);
    setError('');
    setEditor('targets');
  }

  function saveTargets() {
    const next = readTargetDraft(targetDraft);
    void submit(() => localNutrition.saveTargets(next), null, 'Could not save targets. Try again.');
  }

  function applyLocalPresets() {
    if (!configuredNutritionPresets) return;
    setTargetDraft(draftFor(configuredNutritionPresets));
    setReviewingPresets('local');
    setError('');
  }

  function applyEstimatedPresets(estimated: NutritionTargets) {
    setTargetDraft(draftFor(estimated));
    setReviewingPresets('estimate');
    setEditor('targets');
  }

  function saveMode(mode: NutritionMode) {
    void submit(() => localNutrition.saveDayMode(dateKey, mode), null, () => {
      // A write can commit before its acknowledgement fails. Read the saved mode before reporting a failure.
      unconfirmedMode.current = { dateKey, mode };
      setRefresh((count) => count + 1);
    });
  }

  function editEntry(meal: MealEntry) {
    setName(meal.name);
    setAmounts(mealAmounts(meal));
    setError('');
    setEditor('edit');
  }

  function saveCorrection(meal: MealEntry) {
    const nutrients = readMealAmounts(amounts, meal);
    const parts = nutrients.every((value, index) => value === meal.nutrients[index]) ? meal.parts : undefined;
    const source = sourceAfterEdit(meal, name, nutrients);
    void submit(() => localNutrition.updateLog(meal.id, captureDate, { name, nutrients, parts, ...(source && { source }) }), null, 'Could not update meal. Try again.');
  }

  function retryCreate() {
    if (!pending.current) return;
    const { subject, next, write } = pending.current;
    void submit(write, next, `Could not save ${subject}. Try again.`);
  }

  function cancelEditor() {
    if (inFlight.current) return;
    setError('');
    if (pending.current) {
      selectCreatedMealDate(pending.current);
      pending.current = null;
      setRetryingCreate(false);
      setRefresh((count) => count + 1);
    }
    if (editor === 'ingredient') setEditor(ingredientReturn);
    else if (editor === 'catalog') setEditor('favorites');
    else if (editor === 'estimate') setEditor('targets');
    else if (editor === 'edit' || editor === 'delete') setEditor('details');
    else setEditor(null);
  }

  const recipeTotals = recipeNutrients(parts);
  const favoriteResults = favorites.filter((meal) => meal.name.toLowerCase().includes(favoriteQuery.trim().toLowerCase()));
  const editingLocked = saving || retryingCreate;
  const actionProps = { colors, disabled: editingLocked };
  const dataUnavailable = editingLocked || loading || loadError;
  const dayWritesDisabled = dataUnavailable || dateKey > todayKey;
  const originalMeal = editor === 'known' ? catalogDraft : editor === 'edit' ? entry : null;
  const reviewedSource = originalMeal?.source ? sourceAfterEdit(originalMeal, name, readMealAmounts(amounts, originalMeal)) : undefined;
  const visibleError = typeof error === 'string' ? error : error.dateKey === dateKey ? error.message : '';

  return <ScrollView key={editor === 'estimate' || editor === 'catalog' ? editor : 'nutrition'} style={{ backgroundColor: colors.background }}
    contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Nutrition</Text>
      {editor === null && <Action {...actionProps} disabled={dataUnavailable} label="Targets" onPress={openTargets} />}
    </View>
    {visibleError !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{visibleError}</Text>}
    {loadError && <View style={styles.heading}>
      <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not load Nutrition.</Text>
      <Action {...actionProps} disabled={loading || saving} label="Retry loading Nutrition" onPress={() => setRefresh((value) => value + 1)} />
    </View>}
    {editor === null && <>
      <View style={styles.heading}>
        <Action {...actionProps} label="Previous day" onPress={() => moveDay(-1)} />
        <Action {...actionProps} label={dateKey === todayKey ? 'Today' : dateKey} onPress={() => {
          setDateInput(dateKey);
          setError('');
          setEditor('date');
        }} />
        <Action {...actionProps} disabled={editingLocked || dateKey >= todayKey} label="Next day" onPress={() => moveDay(1)} />
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Nutrition mode" style={styles.modes}>
        {nutritionModes.map((mode) => {
          const selected = !loading && !loadError && dayTarget.mode === mode;
          return <Pressable key={mode} accessibilityRole="radio" accessibilityLabel={nutritionModeLabels[mode]}
            accessibilityState={{ checked: selected, disabled: dayWritesDisabled }} disabled={dayWritesDisabled} onPress={() => saveMode(mode)}
            style={[nutritionActionStyle, styles.mode, { backgroundColor: selected ? colors.text : colors.surface, borderColor: colors.border }]}>
            <Text style={{ color: selected ? colors.background : colors.text }}>{nutritionModeLabels[mode]}</Text>
          </Pressable>;
        })}
      </View>
      {!loading && !loadError && <>
        {workout && <Text style={{ color: colors.muted }}>{workout === 'completed' ? 'Lifting logged in Habits' : 'Lifting planned in Habits'}</Text>}
        <NutritionSummary colors={colors} eaten={sumNutrients(meals.map((meal) => meal.nutrients))} target={dayTarget.target} />
      </>}
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Meals</Text>
        <Action {...actionProps} disabled={dayWritesDisabled} label="Log food" primary onPress={startLog} />
      </View>
      {loading || loadError ? <Text style={{ color: colors.muted }}>{loading ? 'Loading meals…' : 'Meals unavailable.'}</Text>
        : meals.length === 0 ? <Text style={{ color: colors.muted }}>No meals logged for this day.</Text>
        : meals.map((meal) => <Pressable key={meal.id} accessibilityRole="button" accessibilityLabel={`Meal details, ${meal.name}`} disabled={editingLocked}
          style={[styles.row, { borderColor: colors.border }]} onPress={() => {
            setEntry(meal);
            setCaptureDate(dateKey);
            setError('');
            setEditor('details');
          }}>
          <Text style={[styles.headingText, { color: colors.text }]}>{meal.name}</Text>
          <Text style={{ color: colors.muted }}>{formatNutrient(meal.nutrients[0])} kcal · {formatNutrient(meal.nutrients[1])} g protein</Text>
        </Pressable>)}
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
      <Action {...actionProps} label="Estimate maintenance" onPress={() => { setError(''); setEditor('estimate'); }} />
      {configuredNutritionPresets && <Action {...actionProps} label="Apply local presets" onPress={applyLocalPresets} />}
      {reviewingPresets && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
        {reviewingPresets === 'local' ? 'Review the local presets below, then save your targets.' : 'Review and edit the estimated targets below before saving.'}
      </Text>}
      {nutritionModes.map((mode) => {
        const day = nutritionModeLabels[mode];
        return <View key={mode} style={styles.field}>
          <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>{day}</Text>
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
    {editor === 'estimate' && <MaintenanceEstimator key={restoreRevision} previous={readTargetDraft(targetDraft)} colors={colors}
      onApply={applyEstimatedPresets} />}
    {editor === 'favorites' && <>
      <Text style={{ color: colors.muted }}>{captureDate}</Text>
      <Action {...actionProps} label="Browse Thai foods" onPress={() => { setError(''); setEditor('catalog'); }} />
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Favorites</Text>
      <TextInput accessibilityLabel="Find a favorite" placeholder="Find a favorite" placeholderTextColor={colors.muted}
        value={favoriteQuery} onChangeText={setFavoriteQuery} editable={!editingLocked}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      {favoriteResults.length === 0 && <Text style={{ color: colors.muted }}>{favorites.length === 0 ? 'No favorites saved.' : 'No matching favorites.'}</Text>}
      {favoriteResults.map((meal) => <View key={meal.id} style={styles.heading}>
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
    {editor === 'catalog' && <ThaiFoodPicker colors={colors} onReview={reviewCatalogMeal} />}
    {entry && editor === 'details' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Meal details</Text>
      <Text style={{ color: colors.text }}>{entry.name}</Text>
      <Text style={{ color: colors.muted }}>{captureDate}</Text>
      {nutrientLabels.map((label, index) => <Text key={label} style={{ color: colors.text }}>{label} · {formatNutrient(entry.nutrients[index])}</Text>)}
      {entry.parts?.map((part, index) => <Text key={index} style={{ color: colors.muted }}>{part.name} · {formatNutrient(part.grams)} g</Text>)}
      {entry.source && <FoodSourceNote colors={colors} fdcId={entry.source.fdcId} source={entry.source} />}
      <Action {...actionProps} label="Edit meal" onPress={() => editEntry(entry)} />
      <Action {...actionProps} label="Remove entry" onPress={() => setEditor('delete')} />
    </>}
    {entry && editor === 'delete' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Remove this meal?</Text>
      <Text style={{ color: colors.text }}>{entry.name} · {captureDate}</Text>
      <Text style={{ color: colors.muted }}>Only this log entry will be removed. Your favorites will stay saved.</Text>
      <Action {...actionProps} label="Confirm remove" onPress={() => {
        void submit(() => localNutrition.removeLog(entry.id, captureDate), null, 'Could not remove meal. Try again.');
      }} />
    </>}
    {editor === 'recipe' && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Build a recipe</Text>
      <Text style={{ color: colors.text }}>Recipe name</Text>
      <TextInput accessibilityLabel="Recipe name" value={recipeName} onChangeText={setRecipeName} maxLength={64} editable={!editingLocked}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      {parts.map((part, index) => <View key={index} style={styles.heading}>
        <Text style={{ color: colors.text }}>{part.name} · {formatNutrient(part.grams)} g</Text>
        <Action {...actionProps} label={`Remove ${part.name}`} onPress={() => setParts((items) => items.filter((_, position) => position !== index))} />
      </View>)}
      <Text style={[styles.headingText, { color: colors.text }]}>Choose an ingredient</Text>
      {ingredients.map((item) => <Pressable accessibilityRole="radio" accessibilityState={{ checked: chosenIngredient?.id === item.id }}
        disabled={editingLocked} key={item.id} style={styles.toggle} onPress={() => setIngredientId(item.id)}>
        <Text style={{ color: colors.text }}>{chosenIngredient?.id === item.id ? '◉' : '○'} {item.name}</Text>
      </Pressable>)}
      <Text style={{ color: colors.text }}>Amount (g)</Text>
      <TextInput accessibilityLabel="Amount (g)" value={grams} onChangeText={setGrams} keyboardType="decimal-pad" editable={!editingLocked && Boolean(chosenIngredient)}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      <Action {...actionProps} disabled={editingLocked || !chosenIngredient} label="Add to recipe" onPress={addRecipePart} />
      <Action {...actionProps} label="Create ingredient" onPress={() => openFoodForm('ingredient', 'recipe')} />
      <Text style={{ color: colors.text }}>
        {formatNutrient(recipeTotals[0])} kcal · {formatNutrient(recipeTotals[1])} g protein · {formatNutrient(recipeTotals[2])} g carbs · {formatNutrient(recipeTotals[3])} g fat
      </Text>
      <Action {...actionProps} disabled={editingLocked || parts.length === 0} label="Save favorite and log" primary
        onPress={() => { void log({ name: recipeName, nutrients: recipeTotals, parts }, true); }} />
    </>}
    {(editor === 'known' || editor === 'ingredient' || editor === 'edit') && <>
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>
        {editor === 'ingredient' ? 'New ingredient' : editor === 'edit' ? 'Edit meal log' : 'Known totals'}
      </Text>
      {reviewedSource && <FoodSourceNote colors={colors} fdcId={reviewedSource.fdcId} source={reviewedSource} />}
      <Text style={{ color: colors.text }}>{editor === 'ingredient' ? 'Ingredient name' : 'Meal name'}</Text>
      <TextInput accessibilityLabel={editor === 'ingredient' ? 'Ingredient name' : 'Meal name'} value={name} onChangeText={setName} maxLength={64} editable={!editingLocked}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      {editor === 'ingredient' && <View style={styles.field}>
        <Text style={{ color: colors.text }}>Reference weight (g)</Text>
        <TextInput accessibilityLabel="Reference weight (g)" value={reference} onChangeText={setReference} keyboardType="decimal-pad" editable={!editingLocked}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
        <Text style={{ color: colors.muted }}>Enter nutrients for that weight.</Text>
      </View>}
      {nutrientLabels.map((label, index) => <View key={label} style={styles.field}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={amounts[index]} keyboardType="decimal-pad" editable={!editingLocked}
          onChangeText={(value) => setAmounts((previous) => previous.map((amount, position) => position === index ? value : amount))}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      </View>)}
      {editor === 'known' ? <>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: favorite }} disabled={editingLocked}
        onPress={() => setFavorite((saved) => !saved)} style={styles.toggle}>
        <Text style={{ color: colors.text }}>{favorite ? '☑' : '☐'} Save as favorite</Text>
        </Pressable>
        <Action {...actionProps} label="Log meal" primary onPress={() => {
          void log({ name, nutrients: readMealAmounts(amounts, catalogDraft), source: reviewedSource }, favorite);
        }} />
      </> : editor === 'ingredient'
        ? <Action {...actionProps} label="Save ingredient" primary onPress={() => { void saveIngredient(); }} />
        : entry && <Action {...actionProps} label="Save correction" primary onPress={() => saveCorrection(entry)} />}
    </>}
    {retryingCreate && <Action colors={colors} disabled={saving} label="Retry save" primary onPress={retryCreate} />}
    {editor !== null && <Action colors={colors} disabled={saving} label="Cancel" onPress={cancelEditor} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: { padding: 20, paddingBottom: 32, gap: 12 },
  title: { fontSize: 34, fontWeight: '700' },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mode: { flexGrow: 1, flexShrink: 1 },
  headingText: { fontSize: 17, fontWeight: '600' },
  favoriteName: { flexShrink: 1 },
  row: { minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 3 },
  field: { gap: 5 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  toggle: { minHeight: 44, justifyContent: 'center' },
});
