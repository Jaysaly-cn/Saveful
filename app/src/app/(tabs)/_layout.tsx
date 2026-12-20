import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { ColorValue, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { useReducedMotion } from '../../components/Motion';
import { useTheme } from '../../lib/theme';

type Name = React.ComponentProps<typeof Ionicons>['name'];
const icon = (on: Name, off: Name) => function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ width: 52, height: 30, backgroundColor: focused ? c.accentSoft : 'transparent',
      borderRadius: 15, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={focused ? on : off} size={21} color={color as string} />
    </View>
  );
};

export default function TabLayout() {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const compact = useWindowDimensions().width < 380;
  return (
    <Tabs screenOptions={{
      headerShown: false,
      animation: reduced ? 'none' : 'fade',
      transitionSpec: reduced ? undefined : { animation: 'timing', config: { duration: 165 } },
      tabBarActiveTintColor: c.accent,
      tabBarInactiveTintColor: c.sub,
      tabBarLabelPosition: 'below-icon',
      sceneStyle: { backgroundColor: c.bg },
      tabBarStyle: {
        backgroundColor: c.card, borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth,
        ...(Platform.OS === 'web'
          ? { height: 70, paddingTop: 7, paddingBottom: 10, boxShadow: `0 -4px 18px ${c.shadow}` } as object
          : { shadowColor: '#26226E', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: -3 } }),
      },
      tabBarLabelStyle: { fontSize: compact ? 10 : 11, fontWeight: '600' },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Library', tabBarIcon: icon('albums', 'albums-outline') }} />
      <Tabs.Screen name="save" options={{ title: 'Save', tabBarIcon: icon('add-circle', 'add-circle-outline') }} />
      <Tabs.Screen name="ask" options={{ title: 'Ask', tabBarIcon: icon('sparkles', 'sparkles-outline') }} />
      <Tabs.Screen name="community" options={{ title: 'Community', tabBarLabel: compact ? 'Social' : 'Community',
        tabBarAccessibilityLabel: 'Community', tabBarIcon: icon('people', 'people-outline') }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: icon('settings', 'settings-outline') }} />
    </Tabs>
  );
}
