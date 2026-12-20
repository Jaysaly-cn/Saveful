// Colors and appearance. Light by default; Settings can switch to Dark or follow the system.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, useColorScheme } from 'react-native';

const light = {
  bg: '#F5F6FA',
  card: '#FFFFFF',
  raised: '#FFFFFF',
  text: '#172038',
  sub: '#596379',
  faint: '#69738A',
  line: '#E3E6EF',
  fill: '#EEF0F6',
  accent: '#5046D6',
  accentSoft: '#EEEDFF',
  accentDeep: '#3F34C0',
  /** Two-stop brand gradient for primary actions and hero surfaces. */
  grad: ['#5B4FE6', '#7A5CF5'] as [string, string],
  onAccent: '#FFFFFF',
  warn: '#915308',
  warnSoft: '#FFF3E0',
  bad: '#B62F42',
  badSoft: '#FFECEB',
  good: '#137457',
  shadow: 'rgba(38,34,110,0.06)',
  scrim: 'rgba(0,0,0,0.45)',
};
export type Palette = typeof light;

const dark: Palette = {
  bg: '#101427',
  card: '#1C2238',
  raised: '#262B43',
  text: '#F6F7FF',
  sub: '#BDC3DA',
  faint: '#979FBC',
  line: '#353A55',
  fill: '#282D46',
  accent: '#C0B9FF',
  accentSoft: '#302D5D',
  accentDeep: '#D8D3FF',
  grad: ['#A99FFF', '#C3B5FF'],
  onAccent: '#161A31',
  warn: '#FFC56E',
  warnSoft: 'rgba(255,159,10,0.16)',
  bad: '#FF929C',
  badSoft: 'rgba(255,69,58,0.18)',
  good: '#30D158',
  shadow: 'rgba(0,0,0,0)',
  scrim: 'rgba(0,0,0,0.55)',
};

export type Appearance = 'light' | 'dark' | 'system';
const KEY = 'appearance';

type Ctx = { c: Palette; dark: boolean; appearance: Appearance; setAppearance: (a: Appearance) => void };
const ThemeContext = createContext<Ctx>({ c: light, dark: false, appearance: 'light', setAppearance: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [appearance, setA] = useState<Appearance>('light');
  useEffect(() => {
    AsyncStorage.getItem(KEY).then((v) => { if (v === 'dark' || v === 'system' || v === 'light') setA(v); });
  }, []);
  const isDark = appearance === 'dark' || (appearance === 'system' && system === 'dark');
  const value = useMemo<Ctx>(() => ({
    c: isDark ? dark : light,
    dark: isDark,
    appearance,
    setAppearance: (a) => { setA(a); AsyncStorage.setItem(KEY, a); },
  }), [isDark, appearance]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

/** Styles that depend on the palette: `const s = useStyles(makeStyles)`. */
export function useStyles<T extends Record<string, any>>(make: (c: Palette, dark: boolean) => T): T {
  const { c, dark: d } = useTheme();
  return useMemo(() => StyleSheet.create(make(c, d)) as T, [c, d, make]);
}

/** Soft iOS-style card shadow (none in dark mode, where cards are lighter than the background). */
export const shadow = (c: Palette) => Platform.select({
  web: { boxShadow: `0 1px 2px ${c.shadow}, 0 6px 20px ${c.shadow}` } as object,
  default: { shadowColor: '#26226E', shadowOpacity: c.shadow === 'rgba(0,0,0,0)' ? 0 : 0.08, shadowRadius: 18,
             shadowOffset: { width: 0, height: 6 }, elevation: 2 },
});

/** Colored glow under a primary button (none in dark mode). */
export const glow = (c: Palette) => c.shadow === 'rgba(0,0,0,0)' ? {} : Platform.select({
  web: { boxShadow: `0 6px 16px rgba(80,70,214,0.28)` } as object,
  default: { shadowColor: c.accent, shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 3 },
});

export const font = {
  largeTitle: { fontSize: 31, fontWeight: '700' as const, letterSpacing: -0.9 },
  title: { fontSize: 26, fontWeight: '700' as const, letterSpacing: -0.55 },
  headline: { fontSize: 17, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 23 },
  callout: { fontSize: 15, lineHeight: 21 },
  sub: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
};
