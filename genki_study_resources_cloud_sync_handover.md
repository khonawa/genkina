# Genki Study Resources (`genkina`) — Cloud Sync Handover

## Overview
- **Project:** Fork of `Hemostatic/genki-study-resources` hosted on Vercel (`genkina.vercel.app`)
- **Goal:** Persist and sync personal Japanese study/quiz progress across devices and browsers for a single user
- **Architecture:**
  - **Storage:** Upstash Redis connected via Vercel Storage integration
  - **Serverless Endpoint:** `/api/progress.js` (gates access with `x-sync-key` header against `SYNC_SECRET_KEY`)
  - **Client Sync Helper:** `resources/javascript/sync.js` (`GenkiSync` object using `localStorage`)
  - **Quiz Integration:** `resources/javascript/genki.js` (merges remote `Results` on load and saves updated `Results` on `endQuiz`)

---

## Current Status

### Local Fix Implemented (2026-11-28; deployment still required)
- Follow-up routing fix: `vercel.json` sets `trailingSlash: true`. Without canonical directory URLs, visiting `/lessons-3rd` makes relative quiz links resolve to `/lesson-0/...` instead of `/lessons-3rd/lesson-0/...`, causing 404s. Redeploy this configuration; existing bad URLs should be replaced with links from `/lessons-3rd/`.
- All pages that use the quiz engine now load `sync.js` before the maintained `genki.js` source. The two edition indexes also load `homepage.js` so cloud results refresh the score badges. Minified copies are no longer used by these pages; no minification build tooling is present in this repository.
- `window.GenkiSync` downloads once per page, merges into `localStorage.Results`, uploads existing local scores, refreshes visible scores, and reports failures while preserving local scores.
- The API validates scores, checks Redis failures, disables response caching, and atomically merges maximum scores using Redis `EVAL` to avoid concurrent-browser overwrites. The token must permit `GET` and `EVAL` (including `GET`/`SET` inside the script).
- Run focused local checks with `node --test tests/sync.test.mjs`. These mock Redis/network calls; authenticated production and two-browser verification are still required.
- Back up scores via Site Settings, deploy these changes to Vercel, verify environment variables and write access, then test both browsers. Use the same personal sync key on both devices; never put Redis credentials in browser code.
- Scores merge by maximum. Clearing local scores does not delete cloud scores; a cloud-reset feature is not implemented.

The reference snippets below describe the earlier implementation, not the current API. Current POST responses contain `{ progress }`, including the atomically merged `Results`.

### Completed
1. **Upstash Redis Provisioned & Connected:** Connected to `genkina` on Vercel (`Production` and `Preview` environments).
2. **`SYNC_SECRET_KEY` Added:** Configured in Vercel **Settings -> Environment Variables** for `Production` and `Preview`.
3. **`/api/progress.js` Deployed & Verified:** Unauthenticated requests to `/api/progress` return `{"error":"Invalid or missing sync key"}` (HTTP `401`).

### Remaining / To Verify
1. **Redeploy After Env Changes:** Ensure a deployment ran *after* adding/updating `SYNC_SECRET_KEY` and Upstash Redis variables.
2. **Verify Write Token Variable:** Confirm a non-read-only REST token variable (such as `STORAGE_KV_REST_API_TOKEN` or `STORAGE_REST_API_TOKEN`) exists in Vercel Environment Variables for `POST` writes.
3. **Verify Script Tag on All Pages:** Ensure `<script src="/resources/javascript/sync.js" defer></script>` is included before `genki.js` on pages where you want sync active.
4. **End-to-End Multi-Browser Test:**
   - Reset `genki_sync_key` in browser (`localStorage.removeItem('genki_sync_key')`) and enter the exact `SYNC_SECRET_KEY` value when prompted.
   - Complete a quiz in Browser 1 and confirm `POST /api/progress` returns HTTP `200`.
   - Open the site in Browser 2 / another device, enter the same `SYNC_SECRET_KEY`, confirm `GET /api/progress` returns HTTP `200`, and verify your saved score appears in `localStorage.Results` and the exercise list.

---

## Reference Snippets

### 1. Serverless Endpoint (`api/progress.js`)
```javascript
export default async function handler(req, res) {
  const clientKey = req.headers['x-sync-key'];
  if (!clientKey || clientKey !== process.env.SYNC_SECRET_KEY) {
    return res.status(401).json({ error: 'Invalid or missing sync key' });
  }

  const redisUrl =
    process.env.STORAGE_KV_REST_API_URL ||
    process.env.STORAGE_REST_API_URL ||
    process.env.SYNC_SECRET_KEY_KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;

  const redisToken =
    process.env.STORAGE_KV_REST_API_TOKEN ||
    process.env.STORAGE_REST_API_TOKEN ||
    process.env.SYNC_SECRET_KEY_KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;

  const storageKey = 'genki_study_progress';

  if (req.method === 'GET') {
    const response = await fetch(`${redisUrl}/get/${storageKey}`, {
      headers: { Authorization: `Bearer ${redisToken}` },
    });
    const data = await response.json();
    return res.status(200).json({ progress: data.result ? JSON.parse(data.result) : {} });
  }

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
```

### 2. HTML Script Tag
```html
<script src="/resources/javascript/sync.js" defer></script>
```

### 3. Browser Console Reset / Test Commands
*(In Chromium DevTools Console, type `allow pasting` and press Enter first if paste protection is active.)*
```javascript
localStorage.removeItem('genki_sync_key');
location.reload();
```