import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { File } from 'expo-file-system';
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode, type ImagePickerAsset } from 'expo-image-picker';

import { localMoney } from '../../storage/local-money';
import { createSlipReader } from './read-slip-text';
import { reviewSlip, type SlipReview } from './slip';

export type ReviewedPhoto = SlipReview & { uri: string };

async function photoId(photo: ImagePickerAsset) {
  const bytes = await (photo.file ?? new File(photo.uri)).arrayBuffer();
  if (!bytes.byteLength) throw new Error('Empty slip photo.');
  const hash = new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes));
  return `slip:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export async function selectSlipPhotos(onProgress: (index: number, total: number) => void) {
  const selection = await launchImageLibraryAsync({
    mediaTypes: ['images'], allowsMultipleSelection: true, quality: 1,
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  if (selection.canceled) return null;

  let unreadable = 0;
  let duplicates = 0;
  const photos = new Map<string, ImagePickerAsset>();
  for (const [index, photo] of selection.assets.entries()) {
    onProgress(index + 1, selection.assets.length);
    try {
      const id = await photoId(photo);
      if (photos.has(id)) duplicates += 1;
      else photos.set(id, photo);
    } catch {
      unreadable += 1;
    }
  }

  const existing = await localMoney.existingSlipIds([...photos.keys()]);
  for (const id of existing) photos.delete(id);
  duplicates += existing.size;

  const reviews: ReviewedPhoto[] = [];
  if (photos.size) {
    const recognize = await createSlipReader();
    for (const [id, photo] of photos) {
      onProgress(reviews.length + 1, photos.size);
      const text = await recognize(photo.uri).catch(() => null);
      reviews.push({ ...reviewSlip(id, text), uri: photo.uri });
    }
  }
  return { reviews, unreadable, duplicates };
}
