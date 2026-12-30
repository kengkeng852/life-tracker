import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File } from 'expo-file-system';
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode, type ImagePickerAsset } from 'expo-image-picker';

import { localMoney } from '../../storage/local-money';
import { createSlipReader } from './read-slip-text';
import { reviewSlip, type SlipReview } from './slip';

export type ReviewedPhoto = SlipReview & { uri: string };
export type ScanProgress = { completed: number; total: number; phase: 'preparing' | 'scanning' };
export type ScanControl = { mode: 'scan' | 'manual' | 'cancel'; stopRecognition?: () => void };

async function photoId(photo: ImagePickerAsset) {
  const bytes = await (photo.file ?? new File(photo.uri)).arrayBuffer();
  if (!bytes.byteLength) throw new Error('Empty slip photo.');
  const hash = new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes));
  return `slip:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export async function selectSlipPhotos(multiple: boolean, control: ScanControl, onProgress: (progress: ScanProgress) => void) {
  const cancelled = () => control.mode === 'cancel';
  const selection = await launchImageLibraryAsync({
    mediaTypes: ['images'], allowsMultipleSelection: multiple, quality: 1,
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  if (selection.canceled || cancelled()) return null;

  let unreadable = 0;
  let duplicates = 0;
  const photos = new Map<string, ImagePickerAsset>();
  for (const [index, photo] of selection.assets.entries()) {
    if (cancelled()) return null;
    onProgress({ completed: index, total: selection.assets.length, phase: 'preparing' });
    try {
      const id = await photoId(photo);
      if (photos.has(id)) duplicates += 1;
      else photos.set(id, photo);
    } catch {
      unreadable += 1;
    }
  }

  const existing = await localMoney.existingSlipIds([...photos.keys()]);
  if (cancelled()) return null;
  for (const id of existing) photos.delete(id);
  duplicates += existing.size;

  const reviews: ReviewedPhoto[] = [];
  if (photos.size) {
    onProgress({ completed: 0, total: photos.size, phase: 'scanning' });
    const stopped = new Promise<null>((resolve) => { control.stopRecognition = () => resolve(null); });
    const recognize = control.mode === 'scan' ? await Promise.race([createSlipReader().catch(() => null), stopped]) : null;
    for (const [id, photo] of photos) {
      if (cancelled()) return null;
      const text = control.mode === 'scan' && recognize ? await Promise.race([recognize(photo.uri).catch(() => null), stopped]) : null;
      if (cancelled()) return null;
      reviews.push({ ...reviewSlip(id, text), uri: photo.uri });
      onProgress({ completed: reviews.length, total: photos.size, phase: 'scanning' });
    }
  }
  return { reviews, unreadable, duplicates };
}
