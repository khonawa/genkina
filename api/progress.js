export default async function handler(req, res) {
  const clientKey = req.headers['x-sync-key'];
  if (!clientKey || clientKey !== process.env.SYNC_SECRET_KEY) {
    return res.status(401).json({ error: 'Invalid or missing sync key' });
  }

  // Replace these two lines in your current file:
  const redisUrl =
    process.env.SYNC_SECRET_KEY_KV_REST_API_URL ||
    process.env.STORAGE_KV_REST_API_URL ||
    process.env.STORAGE_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;
  const redisToken =
    process.env.SYNC_SECRET_KEY_KV_REST_API_TOKEN ||
    process.env.STORAGE_KV_REST_API_TOKEN ||
    process.env.STORAGE_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;

  const storageKey = 'genki_study_progress';

  // Fetch saved progress
  if (req.method === 'GET') {
    const response = await fetch(`${redisUrl}/get/${storageKey}`, {
      headers: { Authorization: `Bearer ${redisToken}` },
    });
    const data = await response.json();
    return res.status(200).json({ progress: data.result ? JSON.parse(data.result) : {} });
  }

  // Save updated progress
  if (req.method === 'POST') {
    const payload = JSON.stringify(req.body.progress || {});
    await fetch(`${redisUrl}/set/${storageKey}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${redisToken}`,
        'Content-Type': 'application/json',
      },
      body: payload,
    });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
