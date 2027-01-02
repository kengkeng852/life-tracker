import { isRunningInExpoGo } from 'expo';
import { Platform, TurboModuleRegistry } from 'react-native';
import { readWithSlipFooter } from './slip';

const manualReader = async (_uri: string): Promise<string | null> => null;

export async function createSlipReader() {
  // Nitro initializes at import time, before the OCR reader can handle errors.
  if (isRunningInExpoGo() || !TurboModuleRegistry.get('NitroModules')) return manualReader;
  try {
    const ocr = await import('react-native-glyph-ocr');
    const reader = (options: Parameters<typeof ocr.recognizeText>[1]) => (uri: string) =>
      readWithSlipFooter(() => ocr.recognizeText(uri, options), () => ocr.recognizeText(uri, {
        ...options, readingOrder: 'rows',
        roi: { unit: 'normalized', x: 0, y: 0.92, width: 1, height: 0.08 },
      }));
    if (Platform.OS === 'android') {
      await ocr.configureModels({ source: 'embedded' });
      return reader({ engine: 'paddle', languages: ['th', 'en'], paddlePack: 'th' });
    }

    const supported = ocr.getSupportedLanguages('vision');
    const languages = ['th', 'en'].filter((language) => supported.some((entry) => entry.language.split('-')[0] === language));
    if (languages.length) return reader({ engine: 'vision', languages });
  } catch {
    // The OCR engine is unavailable in this build.
  }
  return manualReader;
}
