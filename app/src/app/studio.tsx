import { Redirect } from 'expo-router';

// Keep old links usable after moving personal saves into Library.
export default function LegacyStudio() {
  return <Redirect href={{ pathname: '/', params: { view: 'saved', nonce: 'legacy' } }} />;
}
