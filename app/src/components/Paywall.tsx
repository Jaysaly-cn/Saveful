// Membership offer shown on the Community tab to non-members. Purchase is simulated for the demo:
// "Start free trial" just turns membership on (no store, no payment).
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { api, Me } from '../lib/api';
import { font, Palette, shadow, useStyles, useTheme } from '../lib/theme';
import { Button, IconName, tap } from './ui';

const PERKS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'people', title: 'Browse the community', text: 'See the collections other members share: recipes, trips, workouts, finds.' },
  { icon: 'download', title: 'Save in one tap', text: 'Add a whole collection or a single video to your library, notes and frames included.' },
  { icon: 'share-social', title: 'Share your collections', text: 'Publish any collection and see who likes and saves it.' },
  { icon: 'chatbubbles', title: 'Comment and like', text: 'Ask questions and swap tips under every shared collection.' },
];

const PLANS = {
  yearly: { label: 'Yearly', price: '$29.99 / year', sub: '$2.50 / month', badge: 'Save 50%' },
  monthly: { label: 'Monthly', price: '$4.99 / month', sub: 'Cancel anytime', badge: null },
};

export function Paywall({ onJoined }: { onJoined: (me: Me) => void }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [plan, setPlan] = useState<'yearly' | 'monthly'>('yearly');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const join = async () => {
    setBusy(true); setErr(null);
    try { onJoined(await api.startMembership(plan)); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <ScrollView contentContainerStyle={s.page}>
      <LinearGradient colors={[c.accent, '#9B5DE5', '#F15BB5']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
        <View style={s.heroIcon}><Ionicons name="sparkles" size={26} color="#fff" /></View>
        <Text style={s.kicker}>MEMBERS</Text>
        <Text style={s.heroTitle}>Discover what others save</Text>
        <Text style={s.heroText}>Join the community to browse, save and share video collections.</Text>
      </LinearGradient>

      <View style={s.perks}>
        {PERKS.map((p) => (
          <View key={p.title} style={s.perk}>
            <View style={s.perkIcon}><Ionicons name={p.icon} size={18} color={c.accent} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.perkTitle}>{p.title}</Text>
              <Text style={s.perkText}>{p.text}</Text>
            </View>
          </View>
        ))}
      </View>

      {(['yearly', 'monthly'] as const).map((k) => {
        const p = PLANS[k];
        const on = plan === k;
        return (
          <Pressable key={k} onPress={() => { tap(); setPlan(k); }} style={[s.plan, on && s.planOn]}>
            <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? c.accent : c.faint} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={s.planLabel}>{p.label}</Text>
                {p.badge && <Text style={s.badge}>{p.badge}</Text>}
              </View>
              <Text style={s.planSub}>{p.sub}</Text>
            </View>
            <Text style={s.planPrice}>{p.price}</Text>
          </Pressable>
        );
      })}

      <View style={{ paddingHorizontal: 16 }}>
        <Button title="Start 7-day free trial" icon="sparkles" busy={busy} onPress={join} />
        {err && <Text style={{ color: c.bad, marginTop: 10, textAlign: 'center' }}>{err}</Text>}
        <Text style={s.fine}>
          Demo build: no payment is taken and nothing is charged. In the store version the trial
          renews automatically unless cancelled at least 24 hours before it ends.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = (c: Palette) => ({
  page: { paddingBottom: 40 },
  hero: { marginHorizontal: 16, marginTop: 8, borderRadius: 24, padding: 22, paddingTop: 24 },
  heroIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center' as const,
              justifyContent: 'center' as const },
  kicker: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '800' as const, letterSpacing: 1.5, marginTop: 16 },
  heroTitle: { color: '#fff', fontSize: 26, fontWeight: '800' as const, marginTop: 4 },
  heroText: { color: 'rgba(255,255,255,0.9)', ...font.callout, marginTop: 8 },
  perks: { marginHorizontal: 16, marginTop: 14, backgroundColor: c.card, borderRadius: 20, padding: 16, gap: 14, ...shadow(c) },
  perk: { flexDirection: 'row' as const, gap: 12 },
  perkIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: c.accentSoft, alignItems: 'center' as const,
              justifyContent: 'center' as const },
  perkTitle: { ...font.callout, fontWeight: '600' as const, color: c.text },
  perkText: { ...font.sub, color: c.sub, marginTop: 2 },
  plan: { flexDirection: 'row' as const, alignItems: 'center' as const, marginHorizontal: 16, marginTop: 12, padding: 16,
          borderRadius: 18, backgroundColor: c.card, borderWidth: 2, borderColor: 'transparent' },
  planOn: { borderColor: c.accent },
  planLabel: { ...font.headline, color: c.text },
  badge: { fontSize: 11, fontWeight: '700' as const, color: c.onAccent, backgroundColor: c.good, paddingHorizontal: 7,
           paddingVertical: 2, borderRadius: 999, overflow: 'hidden' as const },
  planSub: { ...font.sub, color: c.sub, marginTop: 2 },
  planPrice: { ...font.callout, fontWeight: '600' as const, color: c.text },
  fine: { ...font.caption, color: c.faint, textAlign: 'center' as const, marginTop: 12 },
});
