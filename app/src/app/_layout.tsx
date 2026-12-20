import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { MotionProvider, Reveal, useReducedMotion } from '../components/Motion';
import { ClipboardPrompt } from '../components/ClipboardPrompt';
import { ThemeProvider, useTheme } from '../lib/theme';

// Web only: bilibili refuses cover images requested from another site (it checks the Referer).
// The phone app sends no Referer, so do the same in the browser.
if (typeof document !== 'undefined' && !document.querySelector('meta[name="referrer"]')) {
  const meta = document.createElement('meta');
  meta.name = 'referrer';
  meta.content = 'no-referrer';
  document.head.appendChild(meta);
}

function Root() {
  const reduced = useReducedMotion();
  const { c, dark } = useTheme();
  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Stack screenLayout={({ children }) => <Reveal screen fill>{children}</Reveal>} screenOptions={{
        animation: reduced ? 'none' : 'slide_from_right',
        contentStyle: { backgroundColor: c.bg },
        headerStyle: { backgroundColor: c.bg },
        headerShadowVisible: false,
        headerTintColor: c.accent,
        headerTitleStyle: { color: c.text, fontWeight: '600' },
      }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="studio" options={{ headerShown: false }} />
        <Stack.Screen name="item/[id]" options={{ title: '', headerBackTitle: 'Library' }} />
        <Stack.Screen name="community/[id]" options={{ title: '', headerBackTitle: 'Community' }} />
        <Stack.Screen name="models" options={{ title: 'AI models', headerBackTitle: 'Settings' }} />
        <Stack.Screen name="offline-map" options={{ title: 'Offline maps', headerBackTitle: 'Back' }} />
        <Stack.Screen name="import" options={{ title: 'Import saved videos', headerBackTitle: 'Back' }} />
      </Stack>
      <ClipboardPrompt />
    </>
  );
}

export default function RootLayout() {
  return <ThemeProvider><MotionProvider><Root /></MotionProvider></ThemeProvider>;
}
