import { useFocusEffect } from 'expo-router';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform } from 'react-native';

const Reduced = createContext(false);
export const useReducedMotion = () => useContext(Reduced);

export function MotionProvider({ children }: { children: ReactNode }) {
  const [reduced, setReduced] = useState(() => Platform.OS !== 'web' ||
    (typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches));
  useEffect(() => {
    if (Platform.OS === 'web') {
      const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      const change = () => setReduced(!!media?.matches);
      media?.addEventListener?.('change', change);
      return () => media?.removeEventListener?.('change', change);
    }
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(v => { if (alive) setReduced(v); });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { alive = false; sub.remove(); };
  }, []);
  return <Reduced.Provider value={reduced}>{children}</Reduced.Provider>;
}

// Keep mounted lists, scroll offsets and drafts intact while content changes.
export function Reveal({ children, change, fill, screen }: {
  children: ReactNode; change?: string; fill?: boolean; screen?: boolean;
}) {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(1));
  useFocusEffect(useCallback(() => {
    if (reduced || (screen && Platform.OS !== 'web')) return;
    value.setValue(0);
    const animation = Animated.timing(value, { toValue: 1, duration: screen ? 205 : 165,
      easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    animation.start();
    return () => { animation.stop(); value.setValue(1); };
    // change replays the animation without remounting the content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, screen, reduced, change]));
  return <Animated.View style={[fill && { flex: 1 }, { opacity: value.interpolate({ inputRange: [0, 1], outputRange: [0.42, 1] }),
    transform: [screen ? { translateX: value.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) } :
      { translateY: value.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }] }]}>
    {children}
  </Animated.View>;
}
