import { useStorageRevision } from '../../features/backup/restore-context';
import PlannerScreen from '../../features/planner/planner-screen';

export default function PlannerRoute() {
  const revision = useStorageRevision('planner');
  return <PlannerScreen key={revision} />;
}
