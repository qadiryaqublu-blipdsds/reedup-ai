import fs from 'node:fs';

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (!url.startsWith('https://graph.facebook.com/')) return originalFetch(input, init);
  fs.appendFileSync(process.env.WHATSAPP_MOCK_LOG, `${JSON.stringify(JSON.parse(init.body))}\n`);
  return new Response(JSON.stringify({ messages: [{ id: 'mock-whatsapp-message' }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};
