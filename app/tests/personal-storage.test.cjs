const test = require('node:test');
const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');

// Exercise the real serialized memory writer with the network, React navigation
// and the device key-value store replaced in this test process.
const store = new Map();
let active = 'library-A';
let afterRead;
globalThis.__memoryTest = {
  planScope: async () => active,
  storage: {
    async getItem(key) {
      if (afterRead) afterRead();
      return store.get(key) ?? null;
    },
    async setItem(key, value) { store.set(key, value); },
  },
};
const adapters = {
  './plans': 'export const planScope = globalThis.__memoryTest.planScope;',
  'expo-router': 'export const useFocusEffect = () => {};',
  '@react-native-async-storage/async-storage': 'export default globalThis.__memoryTest.storage;',
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (/\/personal(Memory|State)\.ts$/.test(context.parentURL)) {
      if (adapters[specifier]) return next('data:text/javascript,' + encodeURIComponent(adapters[specifier]), context);
      if (specifier.startsWith('./')) return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  },
});
const { learnPreference } = require('../src/lib/personalMemory.ts');
const { emptyPersonal } = require('../src/lib/personalState.ts');
hooks.deregister();
delete globalThis.__memoryTest;

test('serial writes retain separate signals, stop on account switches and leave disabled libraries untouched', async () => {
  const a = 'saveful.personal.v1:library-A';
  const b = 'saveful.personal.v1:library-B';
  await learnPreference(active, ['Coffee'], 'plan');
  assert.equal(store.size, 0);
  store.set(a, JSON.stringify({ ...emptyPersonal(), learning: true }));
  await Promise.all(['Coffee', 'Photography'].map(topic => learnPreference(active, [topic], 'save')));
  const previous = store.get(a);
  assert.deepEqual(JSON.parse(previous).learned.map(r => r.topic), ['Coffee', 'Photography']);
  afterRead = () => { active = 'library-B'; };
  await learnPreference('library-A', ['Travel'], 'plan');
  afterRead = undefined;
  await learnPreference('library-A', ['Reading'], 'compare');
  await learnPreference('library-B', ['Coffee'], 'save');
  assert.equal(store.get(a), previous);
  assert.equal(store.has(b), false);
  store.set(b, 'malformed');
  await learnPreference(active, ['Coffee'], 'save');
  assert.equal(store.get(b), 'malformed');
});
