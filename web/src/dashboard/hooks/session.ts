import { createContext, useContext } from 'react';
import type { Who } from '../lib/api';
import type { Theme } from './useTheme';

export interface Session {
  who: Who;
  signOut: () => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
}

export const SessionContext = createContext<Session>({ who: {}, signOut: () => {}, theme: 'system', setTheme: () => {} });
export const useSession = (): Session => useContext(SessionContext);
