export function hasCloudConfig() {
  return Boolean(process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

export async function checkCloudConnection() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url + '/rest/v1/rpc/kengy_status', {
      headers: { apikey: key },
      signal: controller.signal,
    });
    return response.ok && await response.json() === 'kengy-ready';
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
