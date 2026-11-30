import { createContext } from 'react';

export const PanabotFocusContext = createContext<{
  focused: boolean;
  setFocused: (focused: boolean) => void;
}>({ focused: false, setFocused: () => undefined });
