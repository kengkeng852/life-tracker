import { useStorageRevision } from '../../features/backup/restore-context';
import { AllTasksScreen } from '../../features/planner/all-tasks-screen';

export default function AllTasksRoute() {
  const revision = useStorageRevision('planner');
  return <AllTasksScreen key={revision} />;
}
