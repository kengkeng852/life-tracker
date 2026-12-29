import { useContext } from 'react';

import { useStorageRevision } from '../features/backup/restore-context';
import HabitsScreen from '../features/habits/habits-screen';
import { WeekReviewContext } from '../features/habits/week-review-context';

export default function HabitsRoute() {
  const revision = useStorageRevision('habits');
  const reviewRequest = useContext(WeekReviewContext);
  return <HabitsScreen key={revision} reviewRequest={reviewRequest} />;
}
