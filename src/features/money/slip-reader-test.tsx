import { isRunningInExpoGo } from 'expo';
import { TurboModuleRegistry } from 'react-native';
import { createSlipReader } from './read-slip-text.native';

jest.mock('expo', () => ({ isRunningInExpoGo: jest.fn() }));
const mockLoadOcr = jest.fn();
jest.mock('react-native-glyph-ocr', () => mockLoadOcr());

afterEach(() => jest.restoreAllMocks());

test.each([true, false])('skips native OCR when Nitro is missing (Expo Go %s)', async expoGo => {
  jest.mocked(isRunningInExpoGo).mockReturnValue(expoGo);
  const lookup = jest.spyOn(TurboModuleRegistry, 'get').mockReturnValue(null);
  const read = await createSlipReader();
  expect(await read('file:///sample.png')).toBeNull();
  expect(mockLoadOcr).not.toHaveBeenCalled();
  if (expoGo) expect(lookup).not.toHaveBeenCalledWith('NitroModules');
  else expect(lookup).toHaveBeenCalledWith('NitroModules');
});
