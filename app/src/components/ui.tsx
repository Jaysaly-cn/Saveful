// Small building blocks shared by every screen.
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { ReactNode, useEffect, useState } from 'react';
import { Animated, Platform, Pressable, PressableProps, StyleProp, StyleSheet, Text, View, ViewStyle }
  from 'react-native';

import { platformStyle } from '../lib/platform';
import { font, glow, Palette, shadow, useStyles, useTheme } from '../lib/theme';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** Brand gradient behind a solid accent control. Put it first inside the control. */
export function GradientFill({ radius }: { radius: number }) {
  const { c } = useTheme();
  return <LinearGradient pointerEvents="none" colors={c.grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
    style={[StyleSheet.absoluteFill, { borderRadius: radius }]} />;
}

export const tap = () => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {}); };

/** Pressable that shrinks a little while held, like iOS cards. */
export function PressableScale({ style, children, scaleTo = 0.97, ...rest }:
  PressableProps & { style?: StyleProp<ViewStyle>; children: ReactNode; scaleTo?: number }) {
  const [v] = useState(() => new Animated.Value(1));
  const to = (n: number) => Animated.spring(v, { toValue: n, useNativeDriver: Platform.OS !== 'web', speed: 40, bounciness: 4 }).start();
  return (
    <Pressable accessibilityRole="button" {...rest} onPressIn={(e) => { to(scaleTo); rest.onPressIn?.(e); }}
      onPressOut={(e) => { to(1); rest.onPressOut?.(e); }}>
      <Animated.View style={[style, { transform: [{ scale: v }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** Source site as a colored name tag, e.g. a black "TikTok" tag. */
export function PlatformTag({ platform, small, onImage }: { platform: string | null | undefined; small?: boolean; onImage?: boolean }) {
  const { dark } = useTheme();
  const p = platformStyle(platform);
  const box: ViewStyle = {
    paddingHorizontal: small ? 6 : 8, paddingVertical: small ? 2 : 3, borderRadius: small ? 5 : 6,
    alignSelf: 'flex-start', overflow: 'hidden',
    ...(p.bg === '#000000' && (dark || onImage) ? { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.35)' } : {}),
  };
  const label = <Text style={{ color: p.fg, fontSize: small ? 10.5 : 12, fontWeight: '700', letterSpacing: 0.2 }}>{p.label}</Text>;
  if (p.gradient) {
    return <LinearGradient colors={p.gradient} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={box}>{label}</LinearGradient>;
  }
  return <View style={[box, { backgroundColor: p.bg }]}>{label}</View>;
}

/** Rounded pill. tone: neutral | accent | warn | bad */
export function Pill({ text, tone = 'neutral', icon, onPress, selected }:
  { text: string; tone?: 'neutral' | 'accent' | 'warn' | 'bad'; icon?: IconName; onPress?: () => void; selected?: boolean }) {
  const s = useStyles(pillStyles);
  const { c } = useTheme();
  const colors = selected ? { bg: c.accent, fg: c.onAccent }
    : tone === 'accent' ? { bg: c.accentSoft, fg: c.accent }
    : tone === 'warn' ? { bg: c.warnSoft, fg: c.warn }
    : tone === 'bad' ? { bg: c.badSoft, fg: c.bad }
    : { bg: c.fill, fg: c.text };
  const body = (
    <View style={[s.pill, { backgroundColor: colors.bg }]}>
      {icon && <Ionicons name={icon} size={13} color={colors.fg} style={{ marginRight: 4 }} />}
      <Text style={[s.text, { color: colors.fg }]} numberOfLines={1}>{text}</Text>
    </View>
  );
  return onPress ? <PressableScale hitSlop={4} accessibilityState={{ selected }}
    onPress={() => { tap(); onPress(); }}>{body}</PressableScale> : body;
}
const pillStyles = (_c: Palette) => ({
  pill: { flexDirection: 'row' as const, alignItems: 'center' as const, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  text: { ...font.sub, flexShrink: 1, fontWeight: '600' as const },
});

/** White rounded panel with an optional small header. */
export function Panel({ title, icon, right, children, style }:
  { title?: string; icon?: IconName; right?: ReactNode; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const s = useStyles(panelStyles);
  const { c } = useTheme();
  return (
    <View style={[s.panel, style]}>
      {title && (
        <View style={s.head}>
          {icon && <View style={{ width: 31, height: 31, alignItems: 'center', justifyContent: 'center',
              borderRadius: 10, marginRight: 10, backgroundColor: c.accentSoft }}>
              <Ionicons name={icon} size={17} color={c.accent} />
            </View>}
          <Text style={s.title}>{title}</Text>
          <View style={{ flex: 1 }} />
          {right}
        </View>
      )}
      {children}
    </View>
  );
}
const panelStyles = (c: Palette) => ({
  panel: { backgroundColor: c.card, borderRadius: 20, padding: 16, marginTop: 14, ...shadow(c) },
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, marginBottom: 10 },
  title: { ...font.headline, flexShrink: 1, color: c.text },
});

export function Button({ title, onPress, icon, kind = 'primary', disabled, busy }:
  { title: string; onPress: () => void; icon?: IconName; kind?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; busy?: boolean }) {
  const { c } = useTheme();
  const primary = kind === 'primary';
  const bg = primary ? c.accent : kind === 'danger' ? c.badSoft : c.fill;
  const fg = primary ? c.onAccent : kind === 'danger' ? c.bad : c.text;
  const inner = <>
    {busy ? <Ionicons name="hourglass-outline" size={18} color={fg} />
      : icon && <Ionicons name={icon} size={19} color={fg} style={{ marginRight: 8 }} />}
    <Text style={{ color: fg, flexShrink: 1, fontSize: 16, fontWeight: '700', letterSpacing: 0.1, marginLeft: busy ? 8 : 0 }}>
      {busy ? 'Working…' : title}</Text>
  </>;
  const box: ViewStyle = { borderRadius: 14, minHeight: 50, padding: 10, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center' };
  return (
    <PressableScale disabled={disabled || busy} accessibilityState={{ disabled: disabled || busy, busy }}
      onPress={() => { tap(); onPress(); }}
      style={[{ borderRadius: 14, opacity: disabled ? 0.45 : 1, marginTop: 10 }, primary && !disabled ? glow(c) : null]}>
      {primary
        ? <LinearGradient colors={c.grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={box}>{inner}</LinearGradient>
        : <View style={[box, { backgroundColor: bg }]}>{inner}</View>}
    </PressableScale>
  );
}

export function EmptyState({ icon, title, text, action }: { icon: IconName; title: string; text: string; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 32, paddingBottom: 20 }}>
      <LinearGradient colors={c.grad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={{ width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={27} color={c.onAccent} />
      </LinearGradient>
      <Text style={{ ...font.title, fontSize: 22, color: c.text, marginTop: 16 }}>{title}</Text>
      <Text style={{ ...font.callout, color: c.sub, marginTop: 8 }}>{text}</Text>
      {action && <View style={{ alignSelf: 'stretch', marginTop: 12 }}>{action}</View>}
    </View>
  );
}

/** Pulsing gray block while content loads. */
export function Skeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const [v] = useState(() => new Animated.Value(0.5));
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(v, { toValue: 0.5, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [v]);
  return <Animated.View style={[{ backgroundColor: c.fill, borderRadius: 8, opacity: v }, style]} />;
}

/** Large iOS title with an optional subtitle and a right-side control. */
export function LargeTitle({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 18, paddingTop: 15, paddingBottom: 6 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ ...font.largeTitle, color: c.text }}>{title}</Text>
        {!!subtitle && <Text style={{ ...font.callout, color: c.sub, marginTop: 4 }}>{subtitle}</Text>}
      </View>
      {right}
    </View>
  );
}
