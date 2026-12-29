export const moodLabels = {
  'very-low': 'Very low',
  low: 'Low',
  okay: 'Okay',
  good: 'Good',
  great: 'Great',
} as const;

export type Mood = keyof typeof moodLabels;

export const moods = Object.keys(moodLabels) as Mood[];

export function isMood(value: unknown): value is Mood {
  return typeof value === 'string' && Object.hasOwn(moodLabels, value);
}
