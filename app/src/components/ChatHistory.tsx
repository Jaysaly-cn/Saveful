import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { chats, Conversation, removeChat } from '../lib/chatHistory';
import { font, useTheme } from '../lib/theme';
import { Pill } from './ui';

export function ChatHistory({ scope, open, close, deleted }: {
  scope: string; open: (chat: Conversation) => void; close: () => void; deleted: (id: string) => void;
}) {
  const { c } = useTheme();
  const [items, setItems] = useState<Conversation[]>();
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState('');
  useEffect(() => {
    let active = true;
    chats(scope).then(list => { if (active) setItems(list); })
      .catch(() => setMessage('Could not read chats on this device.'));
    return () => { active = false; };
  }, [scope]);
  async function remove(id: string) {
    try {
      await removeChat(scope, id);
      setItems(list => list?.filter(item => item.id !== id));
      setConfirm(''); deleted(id);
    } catch { setMessage('Could not remove this chat. Try again.'); }
  }
  const term = search.trim().toLowerCase();
  return <Modal visible animationType="slide" onRequestClose={close}>
    <SafeAreaView style={{ backgroundColor: c.bg, flex: 1 }}>
      <View style={{ alignSelf: 'center', width: '100%', maxWidth: 640, padding: 18, gap: 14, flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ ...font.title, color: c.text, flex: 1 }}>History</Text>
          <Pill text="Done" onPress={close} />
        </View>
        <Text style={{ ...font.sub, color: c.sub }}>On this device · Last 40 chats, 24 turns each. Temporary files are not kept.</Text>
        <TextInput value={search} onChangeText={setSearch} accessibilityLabel="Search chats" placeholder="Search questions and answers"
          placeholderTextColor={c.sub} style={{ ...font.callout, backgroundColor: c.card, color: c.text, borderRadius: 14, padding: 13 }} />
        {!!message && <Text style={{ color: c.bad }}>{message}</Text>}
        <FlatList data={items?.filter(chat => !term || chat.turns.some(turn =>
          (turn.question + ' ' + turn.reply.answer).toLowerCase().includes(term)))}
          keyboardShouldPersistTaps="handled" keyExtractor={item => item.id}
          ListEmptyComponent={<Text style={{ ...font.body, color: c.sub }}>{items ? term ? 'No matching chats.' : 'Your conversations will appear here.' : ''}</Text>}
          renderItem={({ item }) => <View style={{ paddingVertical: 14, borderBottomWidth: 1, borderColor: c.line, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Pressable accessibilityRole="button" onPress={() => open(item)} style={{ flex: 1, gap: 6 }}>
                <Text numberOfLines={2} style={{ ...font.headline, color: c.text }}>{item.title}</Text>
                <Text numberOfLines={2} style={{ ...font.sub, color: c.sub }}>{item.turns[item.turns.length - 1].reply.answer}</Text>
                <Text style={{ ...font.caption, color: c.accent }}>{new Date(item.updated).toLocaleString()} · {item.turns.length} Q&A</Text>
              </Pressable>
              <Pressable accessibilityLabel="Delete chat" accessibilityRole="button" style={{ padding: 10 }} onPress={() => setConfirm(item.id)}>
                <Ionicons name="trash-outline" color={c.sub} size={18} />
              </Pressable>
            </View>
            {confirm === item.id && <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
              <Pill text="Cancel" onPress={() => setConfirm('')} />
              <Pill text="Delete history" tone="bad" onPress={() => remove(item.id)} />
            </View>}
          </View>} />
      </View>
    </SafeAreaView>
  </Modal>;
}
