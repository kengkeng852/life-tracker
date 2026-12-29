import { useStorageRevision } from '../features/backup/restore-context';
import { NotesScreen } from '../features/notes/notes-screen';

export default function NotesRoute() {
  const revision = useStorageRevision('notes');
  return <NotesScreen key={revision} />;
}
