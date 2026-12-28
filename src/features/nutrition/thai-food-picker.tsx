import { Link } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { palettes } from '../../theme/palette';
import { foodSourceUrl, type FoodSource } from './food-source';
import { readDecimal } from './meal';
import { Action } from './nutrition-action';
import { catalogMeal, findThaiFoods, type CatalogFood, type CatalogMeal } from './thai-foods';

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

export function ThaiFoodPicker({ colors, onReview }: { colors: Colors; onReview: (meal: CatalogMeal) => void }) {
  const [query, setQuery] = useState('');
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
      onReview(catalogMeal(selected, readDecimal(grams)));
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
    <Action colors={colors} disabled={false} label="Review totals" primary onPress={() => reviewPortion(food)} />
    <Action colors={colors} disabled={false} label="Back to Thai foods" onPress={() => setFood(null)} />
  </>;

  const results = findThaiFoods(query);
  return <>
    <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Thai foods</Text>
    <Text style={{ color: colors.muted }}>Thai dishes and ingredients from USDA FoodData Central</Text>
    <TextInput accessibilityLabel="Find Thai food" placeholder="Search in Thai or English" placeholderTextColor={colors.muted}
      value={query} onChangeText={setQuery} style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
    {results.length === 0 && <Text style={{ color: colors.muted }}>No matching Thai foods.</Text>}
    {results.map((item) => <Pressable key={item.fdcId} accessibilityRole="button" accessibilityLabel={`${item.name}, ${item.thaiName}`}
      onPress={() => chooseFood(item)} style={[styles.result, { borderColor: colors.border }]}>
      <Text style={{ color: colors.text }}>{item.name}</Text>
      <Text style={{ color: colors.muted }}>{item.thaiName}</Text>
    </Pressable>)}
  </>;
}

const styles = StyleSheet.create({
  heading: { fontSize: 17, fontWeight: '600' },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
  result: { minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 3 },
  source: { minHeight: 44, justifyContent: 'center' },
});
