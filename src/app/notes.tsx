import { useContext } from 'react';

import { RestoreContext } from '../features/backup/restore-context';
import { NotesScreen } from '../features/notes/notes-screen';

export default function NotesRoute() {
  const { revision } = useContext(RestoreContext);
  return <NotesScreen key={revision} />;
}
