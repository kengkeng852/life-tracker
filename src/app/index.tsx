import { useContext } from 'react';

import { RestoreContext } from '../features/backup/restore-context';
import HabitsScreen from '../features/habits/habits-screen';
import { WeekReviewContext } from '../features/habits/week-review-context';

export default function HabitsRoute() {
  const { revision } = useContext(RestoreContext);
  const reviewRequest = useContext(WeekReviewContext);
  return <HabitsScreen key={revision} reviewRequest={reviewRequest} />;
}
