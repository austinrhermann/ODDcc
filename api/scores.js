// The shared leaderboard: one sorted set in Upstash Redis (added to the Vercel project from its
// Storage tab, which sets the REST URL and token below). GET gives the top runs; POST adds one.
// Each entry is one run (a delivery or a race), ranked by its points.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = 'oddcc:board';
const TOP = 20; // runs sent back
const KEEP = 200; // runs kept; the rest are dropped
const MAX_SCORE = 200000; // more than any real run can make: anything over is refused
const NAME = /^[A-Z0-9 ]{1,10}$/;

async function redis(...cmds) {
  const r = await fetch(`${URL_}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  return (await r.json()).map((x) => x.result);
}

async function top() {
  const [flat] = await redis(['ZREVRANGE', KEY, 0, TOP - 1, 'WITHSCORES']);
  const out = [];
  for (let i = 0; i < flat.length; i += 2) {
    try { out.push({ ...JSON.parse(flat[i]), score: Number(flat[i + 1]) }); } catch { /* a bad row */ }
  }
  return out.map(({ name, score, mode, route }) => ({ name, score, mode, route }));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'no database' });
  try {
    if (req.method === 'GET') return res.status(200).json({ top: await top() });
    if (req.method !== 'POST') return res.status(405).end();
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const name = String(b.name || '').toUpperCase().trim();
    const score = Math.round(Number(b.score));
    const mode = b.mode === 'R' ? 'R' : 'D';
    const route = ['A', 'B', 'C'].includes(b.route) ? b.route : 'A';
    if (!NAME.test(name) || !Number.isFinite(score) || score < 0 || score > MAX_SCORE) return res.status(400).json({ error: 'bad entry' });
    // the time and a random tag keep two equal runs by one name apart
    const member = JSON.stringify({ name, mode, route, at: Date.now(), tag: Math.random().toString(36).slice(2, 7) });
    const [, rank] = await redis(['ZADD', KEY, score, member], ['ZREVRANK', KEY, member], ['ZREMRANGEBYRANK', KEY, 0, -(KEEP + 1)]);
    return res.status(200).json({ rank: rank + 1, top: await top() });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
