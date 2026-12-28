import { Platform } from 'react-native';

export async function createSlipReader() {
  // Loading the native dependency can fail in Expo Go. Manual review remains available.
  try {
    const ocr = await import('react-native-glyph-ocr');
    if (Platform.OS === 'android') {
      await ocr.configureModels({ source: 'embedded' });
      return (uri: string) => ocr.recognizeText(uri, { engine: 'paddle', languages: ['th', 'en'], paddlePack: 'th' });
    }

    const supported = ocr.getSupportedLanguages('vision');
    const languages = ['th', 'en'].filter((language) => supported.some((entry) => entry.language.split('-')[0] === language));
    if (languages.length) return (uri: string) => ocr.recognizeText(uri, { engine: 'vision', languages });
  } catch {
    // The OCR engine is unavailable in this build.
  }
  return async (_uri: string): Promise<string | null> => null;
}
