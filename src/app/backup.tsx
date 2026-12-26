import { useContext } from 'react';

import { BackupScreen } from '../features/backup/backup-screen';
import { RestoreContext } from '../features/backup/restore-context';

export default function BackupRoute() {
  const { onRestored } = useContext(RestoreContext);
  return <BackupScreen onRestored={onRestored} />;
}
