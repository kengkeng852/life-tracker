import { useContext } from 'react';

import { RestoreContext } from '../../features/backup/restore-context';
import { AllTasksScreen } from '../../features/planner/all-tasks-screen';

export default function AllTasksRoute() {
  const { revision } = useContext(RestoreContext);
  return <AllTasksScreen key={revision} />;
}
