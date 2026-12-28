import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { palettes } from '../../theme/palette';
import { activityLevels, estimateMaintenance, suggestPresetSplit, type ActivityLevel, type EquationSex } from './maintenance-estimate';
import { formatNutrient, readDecimal } from './meal';
import { Action, nutritionActionStyle } from './nutrition-action';
import { nutritionModeLabels, nutritionModes, type NutritionTargets } from './targets';

type Colors = typeof palettes.ink;

const activityExamples: Record<ActivityLevel, string> = {
  inactive: 'Daily routines such as brief walks, errands and chores.',
  low: 'Daily routines plus activity such as a longer brisk walk.',
  active: 'Daily routines plus regular moderate activity, such as brisk walking and cycling.',
  veryActive: 'Daily routines plus substantial moderate or vigorous activity across the day.',
};

function NumberField({ label, value, onChangeText, whole = false, colors }: {
  label: string; value: string; onChangeText: (value: string) => void; whole?: boolean; colors: Colors;
}) {
  return <View style={styles.field}>
    <Text style={{ color: colors.text }}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} keyboardType={whole ? 'number-pad' : 'decimal-pad'}
      style={[styles.input, { color: colors.text, borderColor: colors.border }]} />
  </View>;
}

function Choice({ label, checked, select, colors }: { label: string; checked: boolean; select: () => void; colors: Colors }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked }} onPress={select}
    style={[nutritionActionStyle, { backgroundColor: checked ? colors.text : colors.surface, borderColor: colors.border }]}>
    <Text style={{ color: checked ? colors.background : colors.text }}>{label}</Text>
  </Pressable>;
}

export function MaintenanceEstimator({ previous, colors, onApply }: {
  previous: NutritionTargets; colors: Colors; onApply: (targets: NutritionTargets) => void;
}) {
  const [fields, setFields] = useState({ age: '', height: '', weight: '', weightsDays: '0', cardioDays: '0' });
  const [sex, setSex] = useState<EquationSex | null>(null);
  const [activity, setActivity] = useState<ActivityLevel | null>(null);
  const [review, setReview] = useState<(ReturnType<typeof suggestPresetSplit> & { maintenance: number }) | null>(null);
  const [error, setError] = useState('');
  const headings = [styles.heading, { color: colors.text }];

  function clearReview() {
    setReview(null);
    setError('');
  }

  function updateField(field: keyof typeof fields, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
    clearReview();
  }

  function calculate() {
    try {
      const maintenance = estimateMaintenance({
        age: readDecimal(fields.age), heightCm: readDecimal(fields.height), weightKg: readDecimal(fields.weight), sex, activity,
      });
      const split = suggestPresetSplit(maintenance, previous, readDecimal(fields.weightsDays), readDecimal(fields.cardioDays));
      setReview({ ...split, maintenance });
      setError('');
    } catch (failure) {
      if (failure instanceof RangeError) setError(failure.message);
    }
  }

  return <>
    <Text accessibilityRole="header" style={headings}>Estimate maintenance</Text>
    <Text style={{ color: colors.muted }}>Estimate daily energy needs for adults 19 and older who are neither pregnant nor breastfeeding.</Text>
    <NumberField colors={colors} label="Age (years)" value={fields.age} whole onChangeText={(value) => updateField('age', value)} />
    <NumberField colors={colors} label="Height (cm)" value={fields.height} onChangeText={(value) => updateField('height', value)} />
    <NumberField colors={colors} label="Weight (kg)" value={fields.weight} onChangeText={(value) => updateField('weight', value)} />
    <View style={styles.field}>
      <Text style={{ color: colors.text }}>Sex category used by the equation</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Sex category used by the equation" style={styles.choices}>
        {(['female', 'male'] as const).map((option) => <Choice key={option} colors={colors} label={option === 'female' ? 'Female' : 'Male'}
          checked={sex === option} select={() => { setSex(option); clearReview(); }} />)}
      </View>
    </View>
    <View style={styles.field}>
      <Text style={{ color: colors.text }}>Usual activity</Text>
      <Text style={{ color: colors.muted }}>Include regular exercise when choosing your usual activity. Habits adds no exercise calories.</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Usual activity" style={styles.choices}>
        {(Object.keys(activityLevels) as ActivityLevel[]).map((option) => <Choice key={option} colors={colors} label={activityLevels[option]}
          checked={activity === option} select={() => { setActivity(option); clearReview(); }} />)}
      </View>
      {activity && <Text style={{ color: colors.muted }}>{activityExamples[activity]}</Text>}
    </View>
    <Text accessibilityRole="header" style={headings}>Days per week</Text>
    <Text style={{ color: colors.muted }}>Choose up to 7 training days combined. The remaining days use Rest.</Text>
    <NumberField colors={colors} label="Weights days" value={fields.weightsDays} whole onChangeText={(value) => updateField('weightsDays', value)} />
    <NumberField colors={colors} label="Run / incline walk days" value={fields.cardioDays} whole onChangeText={(value) => updateField('cardioDays', value)} />
    <Text style={{ color: colors.muted }}>The estimate uses the 2023 National Academies adult energy equations. Suggested macros use 20% protein, 50% carbs and 30% fat.</Text>
    {error !== '' && <Text accessibilityRole="alert" style={{ color: colors.text }}>{error}</Text>}
    <Action colors={colors} disabled={false} label="Calculate estimate" primary={!review} onPress={calculate} />
    {review && <View style={styles.field}>
      <Text accessibilityRole="header" style={headings}>Review suggested targets</Text>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>About {formatNutrient(review.maintenance)} kcal/day on average</Text>
      <Text style={{ color: colors.muted }}>The current calorie gaps between presets distribute that same weekly total.</Text>
      {nutritionModes.map((mode) => {
        const [calories, protein, carbs, fat] = review.targets[mode];
        const days = mode === 'rest' ? review.restDays : readDecimal(mode === 'weights' ? fields.weightsDays : fields.cardioDays);
        return <View key={mode} style={styles.field}>
          <Text style={{ color: colors.text }}>{nutritionModeLabels[mode]} · {days} {days === 1 ? 'day' : 'days'}</Text>
          <Text style={{ color: colors.muted }}>{formatNutrient(calories)} kcal · {formatNutrient(protein)} g protein · {formatNutrient(carbs)} g carbs · {formatNutrient(fat)} g fat</Text>
        </View>;
      })}
      <Action colors={colors} disabled={false} label="Apply to targets" primary onPress={() => onApply(review.targets)} />
    </View>}
  </>;
}

const styles = StyleSheet.create({
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { gap: 6 },
  heading: { fontSize: 17, fontWeight: '600' },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 },
});
