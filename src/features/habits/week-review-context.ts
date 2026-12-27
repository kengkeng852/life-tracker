import { createContext } from 'react';

export type WeekReviewRequest = { onOpened: () => void };

export const WeekReviewContext = createContext<WeekReviewRequest | null>(null);
