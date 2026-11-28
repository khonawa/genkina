// Redis executes this merge atomically, preserving scores from concurrent browsers.
const mergeScript = `
local incoming = cjson.decode(ARGV[1])
local raw = redis.call('GET', KEYS[1])
local saved = raw and cjson.decode(raw) or {}
saved.Results = saved.Results or {}
for edition, exercises in pairs(incoming.Results) do
  saved.Results[edition] = saved.Results[edition] or {}
  for exercise, score in pairs(exercises) do
    local previous = saved.Results[edition][exercise]
    if previous == nil or score > previous then
      saved.Results[edition][exercise] = score
    end
  end
end
saved.updatedAt = ARGV[2]
local result = cjson.encode(saved)
redis.call('SET', KEYS[1], result)
return result
`;

function validResults(results) {
  if (!results || typeof results !== 'object' || Array.isArray(results)) return false;
  return Object.entries(results).every(([edition, exercises]) =>
    ['2nd', '3rd'].includes(edition) && exercises && typeof exercises === 'object' &&
    !Array.isArray(exercises) && Object.entries(exercises).every(([exercise, score]) =>
      exercise.length > 0 && !['__proto__', 'constructor', 'prototype'].includes(exercise) &&
      typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100
    )
  );
}

export default async function handler(req, res) {
  const clientKey = req.headers['x-sync-key'];
  if (!clientKey || clientKey !== process.env.SYNC_SECRET_KEY) {
    return res.status(401).json({ error: 'Invalid or missing sync key' });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');

  const redisUrl = process.env.SYNC_SECRET_KEY_KV_REST_API_URL ||
    process.env.STORAGE_KV_REST_API_URL || process.env.STORAGE_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.SYNC_SECRET_KEY_KV_REST_API_TOKEN ||
    process.env.STORAGE_KV_REST_API_TOKEN || process.env.STORAGE_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) {
    console.error('Genki sync: missing Redis REST configuration');
    return res.status(503).json({ error: 'Cloud storage is not configured' });
  }
  if (req.method === 'POST' && !validResults(req.body?.progress?.Results)) {
    return res.status(400).json({ error: 'Invalid progress: expected Results with edition exercise scores (0-100)' });
  }

  try {
    const command = req.method === 'GET' ? ['GET', 'genki_study_progress'] :
      ['EVAL', mergeScript, '1', 'genki_study_progress',
        JSON.stringify({ Results: req.body.progress.Results }), new Date().toISOString()];
    const response = await fetch(redisUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${redisToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command)
    });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error('Redis rejected the progress command');
    const progress = data.result ? JSON.parse(data.result) : { Results: {} };
    if (!validResults(progress.Results)) throw new Error('Invalid stored progress');
    return res.status(200).json({ progress });
  } catch (error) {
    console.error('Genki sync storage failure:', error.message);
    return res.status(502).json({ error: 'Cloud storage request failed. Local scores are unchanged.' });
  }
}
