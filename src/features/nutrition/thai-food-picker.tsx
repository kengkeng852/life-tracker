import { Link } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { palettes } from '../../theme/palette';
import { foodSourceUrl, type FoodSource } from './food-source';
import { readDecimal, type RecipePart } from './meal';
import { Action } from './nutrition-action';
import { catalogMeal, findThaiFoods, findThaiRecipes, recipeParts, type CatalogFood, type CatalogMeal } from './thai-foods';

type Colors = typeof palettes.ink;

export function FoodSourceNote({ fdcId, source, colors }: { fdcId: number; source?: FoodSource; colors: Colors }) {
  return <View>
    {source && <Text style={{ color: colors.muted }}>
      {source.edited ? 'Edited USDA estimate' : 'USDA estimate'} · {source.grams.toLocaleString(undefined, { maximumFractionDigits: 4 })} g source portion
    </Text>}
    <Link href={foodSourceUrl(fdcId)} asChild>
      <Pressable accessibilityRole="link" style={styles.source}>
        <Text style={{ color: colors.text, textDecorationLine: 'underline' }}>View USDA FoodData Central source</Text>
      </Pressable>
    </Link>
  </View>;
}

export function ThaiFoodPicker({ colors, onReview, forRecipe, onRecipe }: {
  onRecipe?: (name: string, parts: RecipePart[]) => void;
  colors: Colors;
  onReview: (meal: CatalogMeal, food: CatalogFood) => void;
  forRecipe?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(16);
  const [recipeLimit, setRecipeLimit] = useState(5);
  const [food, setFood] = useState<CatalogFood | null>(null);
  const [grams, setGrams] = useState('');
  const [error, setError] = useState('');

  function chooseFood(next: CatalogFood) {
    setFood(next);
    setGrams('');
    setError('');
  }

  function reviewPortion(selected: CatalogFood) {
    try {
      onReview(catalogMeal(selected, readDecimal(grams)), selected);
    } catch (failure) {
      if (failure instanceof RangeError) setError(failure.message);
    }
  }

  if (food) return <>
    <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Choose a portion</Text>
    <Text style={{ color: colors.text }}>{food.name} · {food.thaiName}</Text>
    <Text style={{ color: colors.muted }}>USDA estimates can vary from your recipe or serving.</Text>
    <FoodSourceNote colors={colors} fdcId={food.fdcId} />
    <Action colors={colors} disabled={false} label={`Use ${food.portion.label} (${food.portion.grams} g)`}
      onPress={() => { setGrams(String(food.portion.grams)); setError(''); }} />
    <Text style={{ color: colors.text }}>Portion (g)</Text>
    <TextInput accessibilityLabel="Portion (g)" value={grams} keyboardType="decimal-pad"
      onChangeText={(value) => { setGrams(value); setError(''); }} style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
    {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
    <Action colors={colors} disabled={false} label={forRecipe ? 'Add to recipe' : 'Review totals'} primary onPress={() => reviewPortion(food)} />
    <Action colors={colors} disabled={false} label="Back to Thai foods" onPress={() => setFood(null)} />
  </>;

  const results = findThaiFoods(query);
  const dishes = onRecipe ? findThaiRecipes(query) : [];
  return <>
    <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Thai foods</Text>
    <Text style={{ color: colors.muted }}>Search foods and ingredients by Thai or English name.</Text>
    <TextInput accessibilityLabel="Find Thai food" placeholder="Search in Thai or English" placeholderTextColor={colors.muted}
      value={query} onChangeText={value => { setQuery(value); setLimit(16); setRecipeLimit(5); }}
      style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
    {dishes.length > 0 && <>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Thai recipes · estimates</Text>
      {dishes.slice(0, recipeLimit).map(dish => <Pressable key={dish.thaiName} accessibilityRole="button"
        accessibilityLabel={`${dish.thaiName}, ${dish.name}`} style={[styles.result, { borderColor: colors.border }]}
        onPress={() => onRecipe?.(dish.thaiName, recipeParts(dish))}>
        <Text style={{ color: colors.text }}>{dish.thaiName}</Text>
        <Text style={{ color: colors.muted }}>{dish.name}</Text>
      </Pressable>)}
      {dishes.length > recipeLimit && <Action colors={colors} disabled={false} label="More recipes" onPress={() => setRecipeLimit(n => n + 12)} />}
    </>}
    {results.length === 0 && dishes.length === 0 && <Text style={{ color: colors.muted }}>No matching Thai foods.</Text>}
    {results.length > 0 && <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>USDA foods · {results.length}</Text>}
    {results.slice(0, limit).map((item) => <Pressable key={item.fdcId} accessibilityRole="button" accessibilityLabel={`${item.name}, ${item.thaiName}`}
      onPress={() => chooseFood(item)} style={[styles.result, { borderColor: colors.border }]}>
      <Text style={{ color: colors.text }}>{item.name}</Text>
      <Text style={{ color: colors.muted }}>{item.thaiName}</Text>
    </Pressable>)}
    {results.length > limit && <Action colors={colors} disabled={false} label="More foods" onPress={() => setLimit(n => n + 20)} />}
  </>;
}

const styles = StyleSheet.create({
  heading: { fontSize: 17, fontWeight: '600' },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  result: { minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 3 },
  source: { minHeight: 44, justifyContent: 'center' },
});
