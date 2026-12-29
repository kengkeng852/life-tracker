import { useContext } from 'react';

import { RestoreContext } from '../features/backup/restore-context';
import { ReflectionScreen } from '../features/reflection/reflection-screen';

export default function ReflectionRoute() {
  const { revision } = useContext(RestoreContext);
  return <ReflectionScreen key={revision} />;
}
