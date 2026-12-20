import * as DocumentPicker from 'expo-document-picker';

import { api } from './api';

// The browser's picker must be invoked directly from the user's tap.
export async function chooseVideo(instruction?: string | null) {
  const result = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: true });
  if (result.canceled || !result.assets?.length) return null;
  return api.uploadFile(result.assets[0], instruction?.trim() || undefined);
}
