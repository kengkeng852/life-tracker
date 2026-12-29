import type { Mood } from './mood.ts';

export type Reflection = { mood: Mood; text: string | null };

export const reflectionTextLimit = 500;
