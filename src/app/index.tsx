import { useContext } from 'react';

import { RestoreContext } from '../features/backup/restore-context';
import HabitsScreen from '../features/habits/habits-screen';

export default function HabitsRoute() {
  const { revision } = useContext(RestoreContext);
  return <HabitsScreen key={revision} />;
}
