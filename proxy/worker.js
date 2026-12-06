// Optional Cloudflare Worker that forwards requests to API-Football.
// Only needed if your browser can't call API-Football directly (CORS error).
// Deploy: Cloudflare dashboard → Workers → Create → paste this file → Deploy.
// Then in Pitchwise: Settings → Data source → Advanced → API base URL = https://<your-worker>.workers.dev
// Your API key is still entered in the app and sent in the x-apisports-key header.
const TARGET = 'https://v3.football.api-sports.io';

export default {
  async fetch(request) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'x-apisports-key',
      'Access-Control-Expose-Headers': 'x-ratelimit-requests-remaining, x-ratelimit-requests-limit',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });
    const url = new URL(request.url);
    const upstream = await fetch(TARGET + url.pathname + url.search, {
      headers: { 'x-apisports-key': request.headers.get('x-apisports-key') || '' },
    });
    const res = new Response(upstream.body, upstream);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};
