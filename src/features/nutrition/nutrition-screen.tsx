import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View } from 'react-native';

import { layout, typography } from '../../theme/foundations';
import { DayPicker } from '../../dates/day-picker';
import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date';
import { useToday } from '../../dates/use-today';
import { configuredNutritionPresets, localNutrition } from '../../storage/local-nutrition';
import { localCheckIns } from '../../storage/localCheckIns';
import { NutritionEntryChangedError, NutritionNameConflictError } from '../../storage/nutrition-storage';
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
import { FoodSourceNote, ThaiFoodPicker, ThaiFoodPortion, ThaiFoodResults } from './thai-food-picker';
import type { CatalogFood, CatalogMeal } from './thai-foods';

type Editor = 'add' | 'catalog' | 'catalogIngredient' | 'create' | 'recipes' | 'known' | 'ingredient' | 'recipe' | 'weight' | 'targets' | 'estimate' | 'date' | 'details' | 'edit' | 'delete';
type CreateDestination =
  | { subject: 'meal'; dateKey: string; meal: Meal; next: null }
  | { subject: 'ingredient'; next: 'create' | 'recipe' };
type PendingCreate = CreateDestination & { id: string; write: () => Promise<void> };
type RecipeOrigin = 'add' | 'recipes' | 'create';
type RecipeExit = RecipeOrigin | 'close';
type DatedMode = { dateKey: string; mode: NutritionMode };
type LoggedMeal = { dateKey: string; entry: MealEntry };
const editorTitles: Record<Editor, string> = {
  catalogIngredient: 'Search ingredients',
  weight: 'Adjust weight',
  add: 'Add food', catalog: 'Thai food portion', create: 'Create food', recipes: 'My recipes', known: 'Known totals', ingredient: 'New ingredient',
  recipe: 'Weigh ingredients', targets: 'Daily targets', estimate: 'Estimate maintenance', date: 'Jump to date',
  details: 'Meal details', edit: 'Edit entry', delete: 'Remove entry?',
};

function displayDate(key: string, weekday: 'short' | 'long' = 'short') {
  return parseLocalDate(key)?.toLocaleDateString(undefined, { weekday, day: 'numeric', month: 'long' });
}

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

function mealVariantDetails({ nutrients: [energy, protein, carbs, fat], parts, source }: Meal) {
  const portion = source ? `${source.grams} g source portion`
    : parts?.map(({ name, grams }) => `${name} ${grams} g`).join(', ');
  const macros = `${energy} kcal, ${protein} g protein, ${carbs} g carbs, ${fat} g fat`;
  return portion ? `${portion} · ${macros}` : macros;
}

export function NutritionScreen() {
  const colors = useColorScheme() === 'dark' ? palettes.graphite : palettes.ink;
  const { width, fontScale } = useWindowDimensions();
  const stackedFields = fontScale > 1.25 || width < 340;
  const today = useToday();
  const todayKey = localDateKey(today);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const dateKey = selectedDay ?? todayKey;
  const restoreRevision = useStorageRevision();
  const dataRevision = useStorageRevision('nutrition', 'habits');
  const [refresh, setRefresh] = useState(0);
  const [meals, setMeals] = useState<MealEntry[]>([]);
  const [recent, setRecent] = useState<MealEntry[]>([]);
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
  const [ingredientReturn, setIngredientReturn] = useState<'create' | 'recipe'>('create');
  const [knownReturn, setKnownReturn] = useState<'add' | 'create'>('create');
  const [recipeName, setRecipeName] = useState('');
  const [foodQuery, setFoodQuery] = useState('');
  const [browseCatalog, setBrowseCatalog] = useState(false);
  const [catalogFood, setCatalogFood] = useState<CatalogFood | null>(null);
  const [catalogDraft, setCatalogDraft] = useState<CatalogMeal | null>(null);
  const [entry, setEntry] = useState<MealEntry | null>(null);
  const [logged, setLogged] = useState<LoggedMeal | null>(null);
  const [servings, setServings] = useState('1');
  const [removeFrom, setRemoveFrom] = useState<'details' | 'edit'>('details');
  const [parts, setParts] = useState<RecipePart[]>([]);
  const [weightIndex, setWeightIndex] = useState(0);
  const [weightDraft, setWeightDraft] = useState('');
  const [ingredientPickerOpen, setIngredientPickerOpen] = useState(false);
  const [ingredientId, setIngredientId] = useState('');
  const [grams, setGrams] = useState('');
  const [recipeOrigin, setRecipeOrigin] = useState<RecipeOrigin>('recipes');
  const recipeInitial = useRef<{ name: string; parts: RecipePart[] }>({ name: '', parts: [] });
  const [discardRecipeTo, setDiscardRecipeTo] = useState<RecipeExit | null>(null);
  const [dateDraft, setDateDraft] = useState(dateKey);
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
      localNutrition.listRecentMeals(),
    ]).then(([logs, saved, pantry, planning, plans, completed, recents]) => {
      if (!current) return;
      setMeals(logs);
      setFavorites(saved);
      setRecent(recents);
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
      setRecent([]);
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
    setFoodQuery('');
    setBrowseCatalog(false);
    setCatalogDraft(null);
    setEditor('add');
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
      if (pending.current?.subject === 'meal') {
        const { id, dateKey: savedDay, meal } = pending.current;
        setLogged({ dateKey: savedDay, entry: { ...meal, id } });
      }
      pending.current = null;
      setRetryingCreate(false);
      setEditor(next);
      setRefresh((count) => count + 1);
    } catch (failure) {
      if (failure instanceof NutritionEntryChangedError) {
        setLogged(null);
        setEditor(null);
        setError(failure.message);
        setRefresh((count) => count + 1);
      } else if (pending.current && !(failure instanceof NutritionNameConflictError)) {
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
    pending.current = { ...destination, id, write };
    await write();
  }

  function log(value: Meal, saveFavorite: boolean) {
    return submit(async () => {
      const meal = normalizeMeal(value);
      await create({ subject: 'meal', dateKey: captureDate, meal, next: null }, (id) => localNutrition.log(id, captureDate, meal, saveFavorite));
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

  function openFoodForm(form: 'known' | 'ingredient', returnTo: 'create' | 'recipe' = 'create') {
    setName('');
    setAmounts(['', '', '', '']);
    setReference('100');
    setFavorite(false);
    setCatalogDraft(null);
    setError('');
    setIngredientReturn(returnTo);
    setKnownReturn('create');
    if (returnTo === 'recipe') setIngredientPickerOpen(true);
    setEditor(form);
  }

  function reviewCatalogMeal(meal: CatalogMeal) {
    setCatalogDraft(meal);
    setName(meal.name);
    setAmounts(mealAmounts(meal));
    setFavorite(false);
    setError('');
    setKnownReturn('add');
    setEditor('known');
  }

  function startRecipe(from: RecipeOrigin, title = '', ingredients: RecipePart[] = []) {
    recipeInitial.current = { name: title, parts: ingredients };
    setRecipeOrigin(from);
    setRecipeName(title);
    setParts(ingredients);
    setIngredientPickerOpen(false);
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
      setIngredientPickerOpen(false);
      setGrams('');
      setError('');
    } catch (failure) {
      if (failure instanceof RangeError) setError(Number.isFinite(part.grams) && part.grams > 0 ? failure.message : 'Enter a weight above zero.');
    }
  }

  function viewDate(key: string) {
    if (!parseLocalDate(key)) {
      setError('Enter a valid month, year and day.');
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
    setServings('1');
    setError('');
    setEditor('edit');
  }

  function saveCorrection(meal: MealEntry) {
    void submit(async () => {
      const multiplier = readDecimal(servings);
      if (!(multiplier > 0) || !Number.isFinite(multiplier)) throw new RangeError('Enter servings greater than zero.');
      const base = readMealAmounts(amounts, meal);
      const nutrients: typeof base = [base[0] * multiplier, base[1] * multiplier, base[2] * multiplier, base[3] * multiplier];
      const parts = base.every((value, index) => value === meal.nutrients[index])
        ? meal.parts?.map((part) => ({ ...part, grams: part.grams * multiplier })) : undefined;
      const source = sourceAfterEdit(meal, name, nutrients);
      await localNutrition.updateLog(meal.id, captureDate, { name, nutrients, parts, ...(source && { source }) }, meal);
      setLogged((receipt) => receipt?.entry.id === meal.id ? null : receipt);
    }, null, 'Could not update meal. Try again.');
  }

  function removeEntry(meal: MealEntry, day: string, failure: string) {
    void submit(async () => {
      await localNutrition.removeLog(meal.id, day, meal);
      setLogged((receipt) => receipt?.entry.id === meal.id ? null : receipt);
    }, null, failure);
  }

  function retryCreate() {
    if (!pending.current) return;
    const { subject, next, write } = pending.current;
    void submit(write, next, `Could not save ${subject}. Try again.`);
  }

  function leaveRecipe(destination: RecipeExit) {
    if (inFlight.current) return;
    const initial = recipeInitial.current;
    if (pending.current || recipeName !== initial.name || grams !== '' || JSON.stringify(parts) !== JSON.stringify(initial.parts)) {
      setDiscardRecipeTo(destination);
      return;
    }
    closeRecipe(destination);
  }

  function closeRecipe(destination: RecipeExit) {
    setDiscardRecipeTo(null);
    if (destination === 'close' || pending.current) {
      cancelEditor(true);
    } else {
      setError('');
      setEditor(destination);
    }
  }

  function cancelEditor(discardingRecipe = false) {
    if (inFlight.current) return;
    if (editor === 'recipe' && !discardingRecipe) {
      leaveRecipe('close');
      return;
    }
    setError('');
    if (pending.current) {
      selectCreatedMealDate(pending.current);
      pending.current = null;
      setRetryingCreate(false);
      setRefresh((count) => count + 1);
    }
    if (editor === 'ingredient') setEditor(ingredientReturn);
    else if (editor === 'catalog' || editor === 'create' || editor === 'recipes') setEditor('add');
    else if (editor === 'catalogIngredient' || editor === 'weight') setEditor('recipe');
    else if (editor === 'estimate') setEditor('targets');
    else if (editor === 'edit') setEditor('details');
    else if (editor === 'delete') setEditor(removeFrom);
    else setEditor(null);
  }

  function goBack() {
    if (inFlight.current) return;
    if (discardRecipeTo) {
      setDiscardRecipeTo(null);
    } else if (editor === 'recipe') {
      leaveRecipe(recipeOrigin);
    } else if (!retryingCreate && editor === 'known') {
      setError('');
      setEditor(knownReturn);
    } else cancelEditor();
  }

  const hardwareBack = useRef(goBack);
  useEffect(() => { hardwareBack.current = goBack; });
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android' || editor === null) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      hardwareBack.current();
      return true;
    });
    return () => subscription.remove();
  }, [editor]));

  const recipeTotals = recipeNutrients(parts);
  const normalizedQuery = foodQuery.trim().normalize('NFC').toLowerCase();
  const matchesFood = (meal: MealEntry) => meal.name.normalize('NFC').toLowerCase().includes(normalizedQuery);
  const favoriteResults = favorites.filter(matchesFood);
  const recentResults = recent.filter(matchesFood);
  const savedRecipes = favorites.filter((meal) => meal.parts?.length);
  const editingLocked = saving || retryingCreate;
  const actionProps = { colors, disabled: editingLocked };
  const dataUnavailable = editingLocked || loading || loadError;
  const dayWritesDisabled = dataUnavailable || dateKey > todayKey;
  const originalMeal = editor === 'known' ? catalogDraft : editor === 'edit' ? entry : null;
  const reviewedSource = originalMeal?.source ? sourceAfterEdit(originalMeal, name, readMealAmounts(amounts, originalMeal)) : undefined;
  const visibleError = typeof error === 'string' ? error : error.dateKey === dateKey ? error.message : '';
  const eaten = sumNutrients(meals.map((meal) => meal.nutrients));
  const correctionEnergy = readMealAmounts(amounts, entry)[0] * readDecimal(servings);
  const fieldBorder = { borderColor: colors.border };
  const primaryProps = { ...actionProps, primary: true };
  const fieldRow = [styles.row, stackedFields && styles.stackedField, fieldBorder];
  const rowInput = [styles.input, stackedFields ? styles.stackedInput : styles.rowInput, { color: colors.text, ...fieldBorder }];
  const empty = !loading && !loadError && meals.length === 0;

  function repeatRow(meal: MealEntry, action: 'Add' | 'Repeat') {
    const details = action === 'Repeat' && recent.some((other) => other.name === meal.name && other.id !== meal.id)
      ? mealVariantDetails(meal) : '';
    return <Pressable key={meal.id} accessibilityRole="button" accessibilityLabel={`${action} ${meal.name}${details ? `, ${details}` : ''}`}
      disabled={editingLocked} style={[styles.row, fieldBorder]} onPress={() => { void log(meal, false); }}>
      <View style={styles.shrink}>
        <Text style={{ color: colors.text }}>{meal.name}</Text>
        {details !== '' && <Text style={{ color: colors.muted }}>{details}</Text>}
      </View>
      {details === '' && <Text style={[styles.rowValue, { color: colors.muted }]}>+ {formatNutrient(meal.nutrients[0])} kcal</Text>}
    </Pressable>;
  }

  const scroll = <ScrollView key={editor ?? 'nutrition'} style={styles.container}
    contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
    {editor === null ? <View style={styles.heading}>
      <Action {...actionProps} variant="quiet" label="‹" accessibilityLabel="Previous day" onPress={() => moveDay(-1)} />
      <Action {...actionProps} variant="quiet" label={displayDate(dateKey) ?? dateKey} accessibilityLabel={dateKey === todayKey ? 'Today' : dateKey} onPress={() => {
        setDateDraft(dateKey);
        setError('');
        setEditor('date');
      }} />
      <Action {...actionProps} variant="quiet" label="›" accessibilityLabel="Next day"
        disabled={editingLocked || dateKey >= todayKey} onPress={() => moveDay(1)} />
      <View style={styles.spacer} />
      <Action {...actionProps} variant="quiet" disabled={dataUnavailable} label="Targets" onPress={openTargets} />
    </View> : <View style={styles.heading}>
      <Action colors={colors} disabled={saving} variant="quiet" label="‹ Back" onPress={goBack} />
      {editor === 'date'
        ? <Action {...actionProps} variant="quiet" label="Today" onPress={() => viewDate(todayKey)} />
        : <Action colors={colors} disabled={saving} variant="quiet" label="Cancel" onPress={() => cancelEditor()} />}
    </View>}
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={[styles.title, editor === 'recipe' && stackedFields && styles.compactRecipeTitle,
        { color: colors.text }]}>{editor === null ? 'Nutrition' : editorTitles[editor]}</Text>
    </View>
    {!retryingCreate && visibleError !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{visibleError}</Text>}
    {loadError && <View style={styles.heading}>
      <Text accessibilityRole="alert" style={{ color: colors.text }}>Could not load Nutrition.</Text>
      <Action {...actionProps} disabled={loading || saving} label="Retry loading Nutrition" onPress={() => setRefresh((value) => value + 1)} />
    </View>}
    {editor === null && <>
      {logged && <View style={[styles.receipt, fieldBorder]}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.headingText, { color: colors.text }]}>Food logged</Text>
          <Action {...actionProps} variant="quiet" label="Undo" onPress={() => removeEntry(logged.entry, logged.dateKey, 'Could not undo this food log. Try again.')} />
        </View>
        <View style={styles.heading}>
          <Text style={[styles.shrink, { color: colors.text }]}>{logged.entry.name} added once</Text>
          <Text style={{ color: colors.muted }}>{formatNutrient(logged.entry.nutrients[0])} kcal</Text>
        </View>
        <View style={styles.heading}>
          <Text style={{ color: colors.muted }}>{logged.dateKey === dateKey && !loading && !loadError
            ? `Daily total · ${formatNutrient(eaten[0])} kcal`
            : displayDate(logged.dateKey)}</Text>
          <Action {...actionProps} variant="quiet" label="Dismiss" onPress={() => setLogged(null)} />
        </View>
      </View>}
      {empty && <View style={styles.empty}>
        <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>No food logged</Text>
        <Text style={{ color: colors.muted }}>Choose a favorite or enter a meal.</Text>
      </View>}
      <View accessibilityRole="radiogroup" accessibilityLabel="Nutrition mode" style={styles.modes}>
        {nutritionModes.map((mode) => {
          const selected = !loading && !loadError && dayTarget.mode === mode;
          const label = mode === 'cardio' ? 'Cardio' : nutritionModeLabels[mode];
          return <Pressable key={mode} accessibilityRole="radio" accessibilityLabel={label}
            accessibilityHint={mode === 'cardio' ? nutritionModeLabels.cardio : undefined}
            accessibilityState={{ checked: selected, disabled: dayWritesDisabled }} disabled={dayWritesDisabled} onPress={() => saveMode(mode)}
              style={[nutritionActionStyle, styles.mode, { backgroundColor: selected ? colors.currentDay : colors.background, borderColor: colors.border }]}>
            <Text style={{ color: colors.text, fontWeight: selected ? '700' : '400', textAlign: 'center' }}>{label}</Text>
          </Pressable>;
        })}
      </View>
      {!loading && !loadError && <>
        {workout && <Text style={{ color: colors.muted }}>{workout === 'completed' ? 'Lifting logged in Habits' : 'Lifting planned in Habits'}</Text>}
        <NutritionSummary colors={colors} eaten={eaten} target={dayTarget.target} compact={empty} />
      </>}
      {loading || loadError ? <Text style={{ color: colors.muted }}>{loading ? 'Loading meals…' : 'Meals unavailable.'}</Text>
        : meals.map((meal) => <Pressable key={meal.id} accessibilityRole="button" accessibilityLabel={`Meal details, ${meal.name}`} disabled={editingLocked}
          style={[styles.row, fieldBorder]} onPress={() => {
            setEntry(meal);
            setCaptureDate(dateKey);
            setError('');
            setEditor('details');
          }}>
          <Text style={[styles.shrink, { color: colors.text }]}>{meal.name}</Text>
          <Text style={[styles.rowValue, { color: colors.muted }]}>{formatNutrient(meal.nutrients[0])} kcal</Text>
        </Pressable>)}
    </>}
    {editor === 'date' && <>
      <DayPicker colors={colors} dateKey={dateDraft} disabled={editingLocked} onChange={setDateDraft} />
      <Text accessibilityLiveRegion="polite" style={[styles.headingText, { color: colors.text }]}>
        {displayDate(dateDraft, 'long')}
      </Text>
      <View style={styles.spacer} />
      <Action {...primaryProps} label="View day" onPress={() => viewDate(dateDraft)} />
    </>}
    {editor === 'targets' && <>
      {reviewingPresets && <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
        {reviewingPresets === 'local' ? 'Review the local presets below, then save your targets.' : 'Review and edit the estimated targets below before saving.'}
      </Text>}
      {nutritionModes.map((mode) => {
        const day = mode === 'cardio' ? 'Cardio' : nutritionModeLabels[mode];
        return <View key={mode} style={styles.group}>
          <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>{day}</Text>
          {nutrientLabels.map((label, index) => <View key={label} style={fieldRow}>
            <Text style={{ color: colors.text }}>{label}</Text>
            <TextInput accessibilityLabel={`${day} ${label}`} value={targetDraft[mode][index]} keyboardType="decimal-pad" editable={!saving}
              onChangeText={(value) => setTargetDraft((draft) => ({ ...draft, [mode]: draft[mode].map((amount, position) => position === index ? value : amount) }))}
              style={rowInput} />
          </View>)}
        </View>;
      })}
      <View style={styles.heading}>
        <Action {...actionProps} variant="quiet" label="Estimate maintenance" onPress={() => { setError(''); setEditor('estimate'); }} />
        {configuredNutritionPresets && <Action {...actionProps} label="Apply local presets" onPress={applyLocalPresets} />}
      </View>
    </>}
    {editor === 'estimate' && <MaintenanceEstimator key={restoreRevision} previous={readTargetDraft(targetDraft)} colors={colors}
      onApply={applyEstimatedPresets} />}
    {editor === 'add' && <>
      <TextInput accessibilityLabel="Search foods" placeholder="Thai or English" placeholderTextColor={colors.muted}
        value={foodQuery} onChangeText={setFoodQuery} editable={!editingLocked}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      <View style={styles.modes}>
        <Action {...actionProps} label="My recipes" onPress={() => { setError(''); setEditor('recipes'); }} />
        <Action {...actionProps} label="Create food" onPress={() => { setError(''); setEditor('create'); }} />
        <Action {...actionProps} variant="quiet" label="Browse Thai foods" onPress={() => setBrowseCatalog(true)} />
      </View>
      {(favoriteResults.length > 0 || !normalizedQuery) && <>
        <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Favorites</Text>
        {favoriteResults.length === 0 && <Text style={{ color: colors.muted }}>No favorites saved.</Text>}
        {favoriteResults.map((meal) => repeatRow(meal, 'Add'))}
      </>}
      {(recentResults.length > 0 || !normalizedQuery) && <>
        <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Recent</Text>
        {recentResults.length === 0 && <Text style={{ color: colors.muted }}>No recent food.</Text>}
        {recentResults.map((meal) => repeatRow(meal, 'Repeat'))}
      </>}
      {(browseCatalog || normalizedQuery !== '') && <ThaiFoodResults key={foodQuery} query={foodQuery} colors={colors} disabled={editingLocked}
        onChoose={(food) => { setCatalogFood(food); setError(''); setEditor('catalog'); }}
        onRecipe={(title, ingredients) => startRecipe('add', title, ingredients)} />}
    </>}
    {editor === 'recipes' && <>
      <Action {...primaryProps} label="Build from ingredients" onPress={() => startRecipe('recipes')} />
      {savedRecipes.length === 0 && <Text style={{ color: colors.muted }}>No saved recipes.</Text>}
      {savedRecipes.map((meal) => <Pressable key={meal.id} accessibilityRole="button" accessibilityLabel={`Open recipe, ${meal.name}`}
        disabled={editingLocked} style={[styles.row, fieldBorder]} onPress={() => startRecipe('recipes', meal.name, meal.parts)}>
        <Text style={[styles.shrink, { color: colors.text }]}>{meal.name}</Text>
        <Text style={[styles.rowValue, { color: colors.muted }]}>{formatNutrient(meal.nutrients[0])} kcal</Text>
      </Pressable>)}
    </>}
    {editor === 'create' && <>
      <Action {...actionProps} label="Enter known totals" onPress={() => openFoodForm('known')} />
      <Action {...actionProps} label="Build from ingredients" onPress={() => startRecipe('create')} />
      <Action {...actionProps} label="Create ingredient" onPress={() => openFoodForm('ingredient')} />
      <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Ingredients</Text>
      {ingredients.map((item) => <Text key={item.id} style={{ color: colors.text }}>
        {item.name} · {formatNutrient(item.referenceGrams)} g reference
      </Text>)}
    </>}
    {editor === 'catalog' && catalogFood && <ThaiFoodPortion food={catalogFood} colors={colors} onReview={reviewCatalogMeal}
      backLabel="Back to food search" onBack={goBack} />}
    {editor === 'catalogIngredient' && <ThaiFoodPicker colors={colors} forRecipe onReview={(meal, food) => {
      const part = { name: food.name, referenceGrams: 100, nutrients: food.nutrients, grams: meal.source.grams };
      setParts((current) => [...current, part]);
      setEditor('recipe');
    }} />}
    {entry && editor === 'details' && <>
      <View style={[styles.row, fieldBorder]}>
        <Text style={[styles.shrink, { color: colors.text }]}>{entry.name}</Text>
        <Text style={[styles.rowValue, { color: colors.muted }]}>{displayDate(captureDate)}</Text>
      </View>
      {nutrientLabels.map((label, index) => <View key={label} style={[styles.row, fieldBorder]}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <Text style={[styles.rowValue, { color: colors.muted }]}>{formatNutrient(entry.nutrients[index])}</Text>
      </View>)}
      {entry.parts?.map((part, index) => <Text key={index} style={{ color: colors.muted }}>{part.name} · {formatNutrient(part.grams)} g</Text>)}
      {entry.source && <FoodSourceNote colors={colors} fdcId={entry.source.fdcId} source={entry.source} />}
      <Action {...actionProps} label="Remove entry" onPress={() => { setRemoveFrom('details'); setEditor('delete'); }} />
      <View style={styles.spacer} />
      <Action {...primaryProps} label="Edit meal" onPress={() => editEntry(entry)} />
    </>}
    {entry && editor === 'delete' && <>
      <View style={[styles.row, fieldBorder]}>
        <Text style={[styles.shrink, { color: colors.text }]}>{entry.name}</Text>
        <Text style={[styles.rowValue, { color: colors.muted }]}>{formatNutrient(entry.nutrients[0])} kcal</Text>
      </View>
      <Text style={{ color: colors.muted }}>{displayDate(captureDate, 'long')}</Text>
      <Text style={{ color: colors.muted }}>Your favorite and older logs stay saved.</Text>
      <View style={styles.spacer} />
      <Action {...primaryProps} label="Confirm remove" onPress={() => removeEntry(entry, captureDate, 'Could not remove meal. Try again.')} />
    </>}
    {editor === 'weight' && <>
      <Text style={{ color: colors.text }}>{parts[weightIndex].name} · grams</Text>
      <TextInput accessibilityLabel="Ingredient grams" value={weightDraft} keyboardType="decimal-pad"
        selectTextOnFocus onChangeText={value => { setWeightDraft(value); setError(''); }}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
      <Action {...primaryProps} label="Update weight" onPress={() => {
        const weight = readDecimal(weightDraft);
        try {
          weighIngredient(parts[weightIndex], weight);
          setParts(parts.map((part, i) => i === weightIndex ? { ...part, grams: weight } : part));
          setError('');
          setEditor('recipe');
        } catch (failure) {
          if (failure instanceof RangeError) setError(failure.message);
          else throw failure;
        }
      }} />
    </>}
    {editor === 'recipe' && <>
      <View style={fieldRow}>
        <Text style={{ color: colors.text }}>Recipe name</Text>
        <TextInput accessibilityLabel="Recipe name" value={recipeName} onChangeText={setRecipeName} maxLength={64} editable={!editingLocked} style={rowInput} />
      </View>
      {parts.length > 0 && <Text style={{ color: colors.muted }}>Estimate for the entire recipe. Tap an ingredient to adjust its weight.</Text>}
      {parts.map((part, index) => <View key={index} style={[styles.row, fieldBorder]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Adjust ${part.name}, ${part.grams} g`}
          disabled={editingLocked} style={[styles.shrink, { minHeight: 44, justifyContent: 'center' }]}
          onPress={() => { setWeightIndex(index); setWeightDraft(String(part.grams)); setError(''); setEditor('weight'); }}>
          <Text style={{ color: colors.text }}>{part.name} · {formatNutrient(part.grams)} g</Text>
        </Pressable>
        <Text style={[styles.rowValue, { color: colors.muted }]}>{formatNutrient(weighIngredient(part, part.grams)[0])} kcal</Text>
        <Action {...actionProps} variant="quiet" accessibilityLabel={`Remove ${part.name}`} label="×"
          onPress={() => setParts((items) => items.filter((_, position) => position !== index))} />
      </View>)}
      {ingredientPickerOpen ? <>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[styles.headingText, { color: colors.text }]}>Ingredient weight</Text>
          <Action {...actionProps} variant="quiet" label="Hide ingredients" onPress={() => {
            setError('');
            setIngredientPickerOpen(false);
          }} />
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel="Choose an ingredient" style={styles.modes}>
          {ingredients.map((item) => <Pressable accessibilityRole="radio" accessibilityState={{ checked: chosenIngredient?.id === item.id }}
            disabled={editingLocked} key={item.id} style={styles.toggle} onPress={() => setIngredientId(item.id)}>
            <Text style={{ color: colors.text }}>{chosenIngredient?.id === item.id ? '◉' : '○'} {item.name}</Text>
          </Pressable>)}
        </View>
        <View style={fieldRow}>
          <Text style={{ color: colors.text }}>Weight (g)</Text>
          <TextInput accessibilityLabel="Amount (g)" value={grams} onChangeText={(value) => { setGrams(value); setError(''); }}
            keyboardType="decimal-pad" editable={!editingLocked && Boolean(chosenIngredient)} style={rowInput} />
        </View>
        <Action {...actionProps} disabled={editingLocked || !chosenIngredient} label="Add to recipe" onPress={addRecipePart} />
      </> : <Action {...actionProps} label="Add ingredient" onPress={() => setIngredientPickerOpen(true)} />}
      {!ingredientPickerOpen && <Action {...actionProps} label="Search ingredients" onPress={() => {
        setError('');
        setEditor('catalogIngredient');
      }} />}
      <Action {...actionProps} variant="quiet" label="Create ingredient" onPress={() => openFoodForm('ingredient', 'recipe')} />
      <Text style={[styles.headingText, { color: colors.text }]}>Total {formatNutrient(recipeTotals[0])} kcal</Text>
      <Text style={{ color: colors.muted }}>
        {formatNutrient(recipeTotals[1])} g protein · {formatNutrient(recipeTotals[2])} g carbs · {formatNutrient(recipeTotals[3])} g fat
      </Text>
    </>}
    {(editor === 'known' || editor === 'ingredient' || editor === 'edit') && <>
      {reviewedSource && <FoodSourceNote colors={colors} fdcId={reviewedSource.fdcId} source={reviewedSource} />}
      <View style={fieldRow}>
        <Text style={{ color: colors.text }}>{editor === 'ingredient' ? 'Ingredient name' : 'Meal name'}</Text>
        <TextInput accessibilityLabel={editor === 'ingredient' ? 'Ingredient name' : 'Meal name'} value={name} onChangeText={setName} maxLength={64} editable={!editingLocked}
          style={rowInput} />
      </View>
      {editor === 'edit' && entry && <>
        <View style={fieldRow}>
          <Text style={{ color: colors.text }}>Servings of current entry</Text>
          <TextInput accessibilityLabel="Servings of current entry" value={servings} onChangeText={setServings}
            keyboardType="decimal-pad" editable={!editingLocked} style={rowInput} />
        </View>
        <View style={[styles.row, fieldBorder]}>
          <Text style={{ color: colors.text }}>Adjusted energy</Text>
          <Text style={[styles.rowValue, { color: colors.muted }]}>{Number.isFinite(correctionEnergy) && correctionEnergy >= 0 ? `${formatNutrient(correctionEnergy)} kcal` : '—'}</Text>
        </View>
        <Text style={{ color: colors.muted }}>Only this entry will change. Nutrient amounts below are for one serving of the current entry.</Text>
      </>}
      {editor === 'ingredient' && <View style={styles.field}>
        <Text style={{ color: colors.text }}>Reference weight (g)</Text>
        <TextInput accessibilityLabel="Reference weight (g)" value={reference} onChangeText={setReference} keyboardType="decimal-pad" editable={!editingLocked}
          style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
        <Text style={{ color: colors.muted }}>Enter nutrients for that weight.</Text>
      </View>}
      {nutrientLabels.map((label, index) => <View key={label} style={fieldRow}>
        <Text style={{ color: colors.text }}>{label}</Text>
        <TextInput accessibilityLabel={label} value={amounts[index]} keyboardType="decimal-pad" editable={!editingLocked}
          onChangeText={(value) => setAmounts((previous) => previous.map((amount, position) => position === index ? value : amount))}
          style={rowInput} />
      </View>)}
      {editor === 'known' ? <>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: favorite }} disabled={editingLocked}
        onPress={() => setFavorite((saved) => !saved)} style={[styles.row, fieldBorder]} accessibilityLabel="Save as favorite">
        <Text style={{ color: colors.text }}>Save as favorite</Text>
        <Text style={{ color: colors.muted }}>{favorite ? 'Yes' : 'No'}</Text>
        </Pressable>
        <View style={styles.spacer} />
        <Action {...primaryProps} label="Log meal" onPress={() => {
          void log({ name, nutrients: readMealAmounts(amounts, catalogDraft), source: reviewedSource }, favorite);
        }} />
      </> : editor === 'ingredient'
        ? <><View style={styles.spacer} /><Action {...primaryProps} label="Save ingredient" onPress={() => { void saveIngredient(); }} /></>
        : entry && <>
          <Action {...actionProps} variant="quiet" label="Remove entry" onPress={() => { setRemoveFrom('edit'); setError(''); setEditor('delete'); }} />
          <View style={styles.spacer} />
          <Action {...primaryProps} label="Save correction" onPress={() => saveCorrection(entry)} />
        </>}
    </>}
  </ScrollView>;

  return <KeyboardAvoidingView style={[styles.container, { backgroundColor: colors.background }]}
    behavior={editor !== null && Platform.OS === 'ios' ? 'padding' : undefined}>
    {discardRecipeTo ? <ScrollView style={styles.container} contentContainerStyle={styles.screen}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Discard recipe changes?</Text>
      {retryingCreate && <Text style={{ color: colors.muted }}>The meal may already be logged. Discard returns to your log so you can check.</Text>}
      <Action colors={colors} disabled={false} label="Keep editing" primary onPress={() => setDiscardRecipeTo(null)} />
      <Action colors={colors} disabled={false} label="Discard" onPress={() => closeRecipe(discardRecipeTo)} />
    </ScrollView> : <>
    {scroll}
    {(editor === null || editor === 'targets' || editor === 'recipe' || retryingCreate) &&
      <View style={[styles.footer, fieldBorder]}>
        {editor === null && <Action {...primaryProps} disabled={dayWritesDisabled} label="Add food" onPress={startLog} />}
        {editor === 'targets' && <Action {...primaryProps} label="Save targets" busy={saving} onPress={saveTargets} />}
        {editor === 'recipe' && !retryingCreate && <>
          <Action {...actionProps} disabled={editingLocked || parts.length === 0} label="Log once"
            onPress={() => { void log({ name: recipeName, nutrients: recipeTotals, parts }, false); }} />
          <Action {...primaryProps} disabled={editingLocked || parts.length === 0} busy={saving} label="Save favorite and log"
            onPress={() => { void log({ name: recipeName, nutrients: recipeTotals, parts }, true); }} />
        </>}
        {retryingCreate && <>
          {visibleError !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{visibleError}</Text>}
          <Action colors={colors} disabled={saving} busy={saving} label="Retry save" primary onPress={retryCreate} />
        </>}
      </View>}
    </>}
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  screen: { flexGrow: 1, paddingHorizontal: layout.pageInset, paddingTop: 12, paddingBottom: 22, gap: 8 },
  title: { ...typography.title, flexShrink: 1, marginBottom: 10 },
  compactRecipeTitle: { fontSize: 24 },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  spacer: { flexGrow: 1 },
  receipt: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 12 },
  empty: { paddingVertical: 12, gap: 8 },
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mode: { flexGrow: 1, flexShrink: 1 },
  headingText: { fontSize: 17, fontWeight: '600' },
  shrink: { flex: 1 },
  row: { minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowValue: { textAlign: 'right', flexShrink: 1, fontVariant: ['tabular-nums'] },
  rowInput: { flex: 1, maxWidth: '62%', minWidth: 0, borderWidth: 0, textAlign: 'right' },
  stackedField: { flexDirection: 'column', alignItems: 'stretch', paddingVertical: 8 },
  stackedInput: { width: '100%' },
  group: { gap: 2, paddingTop: 4 },
  field: { gap: 5 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  toggle: { minHeight: 44, maxWidth: '100%', paddingHorizontal: 8, justifyContent: 'center' },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: layout.pageInset, paddingTop: 8, paddingBottom: 12, gap: 6 },
});
