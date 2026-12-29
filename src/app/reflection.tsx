import { useStorageRevision } from '../features/backup/restore-context';
import { ReflectionScreen } from '../features/reflection/reflection-screen';

export default function ReflectionRoute() {
  const revision = useStorageRevision('reflections');
  return <ReflectionScreen key={revision} />;
}
