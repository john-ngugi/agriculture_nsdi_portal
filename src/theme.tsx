import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { GlobalTheme } from '@carbon/react';

export type ThemeMode = 'light' | 'dark';
/** Carbon theme used for each mode */
export const CARBON_THEME = { light: 'white', dark: 'g100' } as const;

const KEY = 'nsdi.theme';

function initialMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage unavailable */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const Ctx = createContext<{ mode: ThemeMode; toggle: () => void }>({ mode: 'light', toggle: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(initialMode);

  useEffect(() => {
    // Apply the Carbon zone class to <html> so every token (incl. body background) follows the theme
    const root = document.documentElement;
    root.classList.remove('cds--white', 'cds--g100');
    root.classList.add(`cds--${CARBON_THEME[mode]}`);
    root.dataset.theme = mode;
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      /* ignore */
    }
  }, [mode]);

  const toggle = useCallback(() => setMode((m) => (m === 'dark' ? 'light' : 'dark')), []);

  return (
    <Ctx.Provider value={{ mode, toggle }}>
      <GlobalTheme theme={CARBON_THEME[mode]}>{children}</GlobalTheme>
    </Ctx.Provider>
  );
}

export const useThemeMode = () => useContext(Ctx);

/** Theme name for @carbon/charts options */
export const useChartTheme = () => CARBON_THEME[useThemeMode().mode];
