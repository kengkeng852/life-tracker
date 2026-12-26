import { useContext } from 'react';

import { RestoreContext } from '../../features/backup/restore-context';
import PlannerScreen from '../../features/planner/planner-screen';

export default function PlannerRoute() {
  const { revision } = useContext(RestoreContext);
  return <PlannerScreen key={revision} />;
}
