import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { Purpose } from '../lib/intent';
import { font, useTheme } from '../lib/theme';


const presets = [
  ['Shots', 'camera-outline', 'frames'],
  ['Items', 'cube-outline', 'objects'],
  ['Steps', 'list-outline', 'guide'],
  ['Settings', 'options-outline', 'settings'],
  ['Compare', 'git-compare-outline', 'compare'],
  ['Moments', 'time-outline', 'moments'],
] as const;

export function IntentInput({ value, onChange, busy, preset, onPreset }: {
  preset?: Purpose; onPreset: (next?: Purpose) => void;
  value: string; onChange: (text: string) => void; busy: boolean;
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ ...font.headline, color: c.text }}>What do you want to remember?</Text>
      <Text style={{ ...font.sub, color: c.sub }}>Optional. Pick a use, write a request, or skip both.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {presets.map(([name, icon, purpose]) => {
          const selected = preset === purpose;
          const color = selected ? c.onAccent : c.accent;
          return (
            <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} aria-pressed={selected} disabled={busy}
              onPress={() => onPreset(selected ? undefined : purpose)}
              style={{ flexGrow: 1, flexBasis: '29%', paddingVertical: 10,
                borderRadius: 12, alignItems: 'center', gap: 5, backgroundColor: selected ? c.accent : c.accentSoft }}>
              <Ionicons name={selected ? 'checkmark-circle-outline' : icon} size={20} color={color} />
              <Text style={{ ...font.caption, color, fontWeight: '600', textAlign: 'center' }}>{name}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput accessibilityLabel="What do you want to remember?" multiline editable={!busy}
        value={value} onChangeText={onChange} placeholder="e.g. Only the camera settings, not the phone review" maxLength={1000} placeholderTextColor={c.sub}
        style={{ ...font.body, color: c.text, backgroundColor: c.fill, borderRadius: 12,
          padding: 12, minHeight: 68, maxHeight: 160, textAlignVertical: 'top' }} />
    </View>
  );
}
