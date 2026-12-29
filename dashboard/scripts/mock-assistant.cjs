const originalFetch = globalThis.fetch;

globalThis.fetch = function (input, options) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === 'api.openai.com') {
    if (url.href !== 'https://api.openai.com/v1/responses') throw new Error('Unexpected OpenAI fixture request.');
    return originalFetch(process.env.SUPABASE_URL + '/mock-openai', options);
  }
  return originalFetch(input, options);
};
