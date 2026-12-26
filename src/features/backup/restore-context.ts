import { createContext } from 'react';

// Recreate local storage readers after a restore without replacing their routes.
export const RestoreContext = createContext({ revision: 0, onRestored: () => {} });
