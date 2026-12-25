# Instant Refresh helper (Cloudflare Worker, free plan)

Without this, the **Refresh data** button loads the newest numbers GitHub has saved (updated every 3 hours).
With it, one press fetches live numbers from YouTube in about a second.

## Why a helper
A public web page can't hold your YouTube API key or a GitHub token: anyone could read it from the page.
This Worker keeps the key in Cloudflare's secret storage and sends the page only public counts.

## Guards that protect your quota
- Answers are cached for 2 minutes, so repeated presses cost nothing extra.
- A daily cap of 1,500 units for the Worker (YouTube allows 10,000 a day; the GitHub updates use about 100).
  Past the cap it shows the last live numbers instead of asking YouTube again.
- Only your dashboard's site may read its answers from a web page.
- Each press costs about 3 units.

## Setup (about 10 minutes, all free)
1. Open a free account at https://dash.cloudflare.com/sign-up (yours to open).
2. **Workers & Pages > Create > Create Worker**. Name it `bog-live`, press **Deploy**.
3. **Edit code**, replace everything with `worker/worker.js` from this repo, press **Deploy**.
4. **Storage & Databases > KV > Create**, name it `bog-quota`.
5. Back in the Worker: **Settings > Bindings > Add > KV namespace**, variable name `QUOTA`, pick `bog-quota`.
6. **Settings > Variables and Secrets > Add**:
   - `YT_API_KEY`, type **Secret**: your YouTube Data API key (type it yourself; it's never shown again)
   - `CHANNEL_ID`, type Text: `UC1l91fLgMl-c0_RAtOGcN6Q`
   - `ALLOWED_ORIGIN`, type Text: `https://vatsal-patel-sales.github.io`
7. Copy the Worker's address (like `https://bog-live.yourname.workers.dev`) and put it in `config.json` as
   `"live_url": "https://bog-live.yourname.workers.dev/live"`.

Never put the key in config.json, the page, or anywhere in this repo.
