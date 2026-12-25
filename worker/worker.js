// Blanket of Grace live numbers: a small Cloudflare Worker (free plan).
//
// The dashboard's Refresh button asks this Worker for live numbers. The Worker asks YouTube
// with your API key and sends back only public counts, so the key never reaches anyone's browser.
//
// Guards so strangers can't drain your YouTube quota:
//  - Answers are cached for CACHE_SECONDS, so many presses in a row cost nothing extra.
//  - A daily cap (DAILY_UNIT_CAP) on the units this Worker spends, counted in a KV store.
//    Past the cap it sends the last saved answer instead of asking YouTube again.
//  - Only your dashboard's site is allowed to read the answer from a web page.
//
// Settings (Cloudflare dashboard > your Worker > Settings > Variables and Secrets):
//  YT_API_KEY      secret   your YouTube Data API key (the same one GitHub has)
//  CHANNEL_ID      text     UC1l91fLgMl-c0_RAtOGcN6Q
//  ALLOWED_ORIGIN  text     https://vatsal-patel-sales.github.io
//  QUOTA           KV store binding (Storage > KV), used for the daily count and the last answer

const CACHE_SECONDS = 120;
const DAILY_UNIT_CAP = 1500; // well under YouTube's 10,000 a day, leaving room for the GitHub updates
const API = "https://www.googleapis.com/youtube/v3/";

function pacificDay(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d);
}

function cors(env, origin) {
  const ok = origin && origin === env.ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": ok ? origin : env.ALLOWED_ORIGIN || "null",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
  };
}

function reply(body, env, origin, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${CACHE_SECONDS}`, ...cors(env, origin) },
  });
}

async function yt(env, endpoint, params, counter) {
  const u = new URL(API + endpoint);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("key", env.YT_API_KEY);
  counter.units += 1; // every list call this Worker makes costs 1 unit
  const r = await fetch(u.toString());
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // Never pass YouTube's raw message on: keep the answer short and free of the key.
    throw new Error(`YouTube said no (${r.status} ${(j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || ""})`.trim());
  }
  return j;
}

async function liveNumbers(env, counter) {
  const ch = await yt(env, "channels", { part: "statistics,contentDetails", id: env.CHANNEL_ID }, counter);
  const c = (ch.items || [])[0];
  if (!c) throw new Error("Channel not found");
  const uploads = c.contentDetails.relatedPlaylists.uploads;
  const ids = [];
  let page = "";
  for (let i = 0; i < 4; i++) { // up to 200 newest uploads
    const pl = await yt(env, "playlistItems", { part: "contentDetails", playlistId: uploads, maxResults: "50", ...(page ? { pageToken: page } : {}) }, counter);
    for (const it of pl.items || []) ids.push(it.contentDetails.videoId);
    page = pl.nextPageToken;
    if (!page) break;
  }
  const videos = [];
  for (let i = 0; i < ids.length; i += 50) {
    const v = await yt(env, "videos", { part: "statistics,status", id: ids.slice(i, i + 50).join(",") }, counter);
    for (const it of v.items || []) {
      if (it.status && it.status.privacyStatus !== "public") continue;
      const s = it.statistics || {};
      videos.push({ id: it.id, views: +s.viewCount || 0, likes: s.likeCount == null ? null : +s.likeCount, comments: s.commentCount == null ? null : +s.commentCount });
    }
  }
  const s = c.statistics || {};
  return {
    channel: { subscribers: s.hiddenSubscriberCount ? null : +s.subscriberCount, views: +s.viewCount || 0, videos: videos.length },
    videos,
  };
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin");
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env, origin) });
    if (request.method !== "GET") return reply({ ok: false, error: "GET only" }, env, origin, 405);
    if (!env.YT_API_KEY || !env.CHANNEL_ID || !env.QUOTA) return reply({ ok: false, error: "Worker settings are missing" }, env, origin, 500);

    // 1. Same answer for everyone for CACHE_SECONDS (cache key ignores any query string).
    const cache = caches.default;
    const key = new Request(new URL("/live", request.url).toString());
    const hit = await cache.match(key);
    if (hit) {
      const h = new Response(hit.body, hit);
      for (const [k, v] of Object.entries(cors(env, origin))) h.headers.set(k, v);
      return h;
    }

    // 2. Daily cap.
    const today = pacificDay();
    const used = +(await env.QUOTA.get("units:" + today)) || 0;
    const last = await env.QUOTA.get("last", "json");
    if (used >= DAILY_UNIT_CAP) {
      return reply({ ok: true, capped: true, ...(last || {}), units_today: used, cap: DAILY_UNIT_CAP }, env, origin);
    }

    // 3. Ask YouTube.
    const counter = { units: 0 };
    try {
      const data = await liveNumbers(env, counter);
      const total = used + counter.units;
      const body = { ok: true, at: new Date().toISOString(), ...data, units_today: total, cap: DAILY_UNIT_CAP, day: today };
      await env.QUOTA.put("units:" + today, String(total), { expirationTtl: 60 * 60 * 24 * 3 });
      await env.QUOTA.put("last", JSON.stringify({ at: body.at, channel: body.channel, videos: body.videos }));
      const res = reply(body, env, origin);
      ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    } catch (e) {
      if (counter.units) await env.QUOTA.put("units:" + today, String(used + counter.units), { expirationTtl: 60 * 60 * 24 * 3 });
      return reply({ ok: false, error: String(e.message || e), units_today: used + counter.units, cap: DAILY_UNIT_CAP, ...(last ? { last } : {}) }, env, origin, 502);
    }
  },
};
