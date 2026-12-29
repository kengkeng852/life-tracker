export async function createSlipReader() {
  // Browsers can still review selected photos manually.
  return async (_uri: string): Promise<string | null> => null;
}
