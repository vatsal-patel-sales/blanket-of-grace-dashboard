# Blanket of Grace · Channel Dashboard

A small website for a YouTube channel that GitHub hosts for free (GitHub Pages) and updates by itself (GitHub Actions).

It shows:
- **Live numbers**: subscribers, total views, gains in the last 24 hours and 7 days, charts over time
- **Road to monetization**: progress to YouTube's early and full Partner Program tiers
- **Next video ideas**: ranked from the channel's own numbers, each with the reason and the real figures behind it
- **Turn viewers into subscribers**: tips ordered by what the numbers say matters most
- **What's working**: top videos by views per day, Shorts vs long videos
- **All public videos**: sortable table with views, 7-day gain, likes, comments
- **Viewer questions** from public comments on top videos

Setup: see **[SETUP.md](SETUP.md)**.

## How it works

| Part | What it does |
|---|---|
| `.github/workflows/update.yml` | Runs every 3 hours: gets the numbers, saves them in `data/`, publishes the site |
| `scripts/update.py` | Calls the YouTube Data API v3 with the `YT_API_KEY` secret. Python standard library only |
| `scripts/ideas.py` | Simple rules that turn the numbers into ideas and subscriber tips. No paid AI |
| `index.html`, `assets/` | The website. Reads `data/*.json` |
| `config.json` | Channel handle, YPP thresholds, numbers typed in from Studio, planned titles |
| `tests/` | Offline tests with sample data: `python3 -m unittest discover -s tests` |

Preview with sample data on your own computer:

```
python3 scripts/update.py --fixture tests/fixture.json --data preview/data
cp -r index.html assets config.json preview/
cd preview && python3 -m http.server 8000
```
Then open http://localhost:8000.

## Limits of the public API

- Watch hours, revenue, impressions, click-through rate and where subscribers came from are not public; they're in YouTube Studio.
- YouTube rounds subscriber counts above 1,000 (for example 1,234 shows as 1,230).
- Shorts views "last 90 days" is worked out from public view counts; YouTube's own count for YPP (Studio > Earn) can be lower.

## Instant Refresh and API quota
- The site shows how many YouTube API units it used today against the 10,000 a day limit (our own count, saved in `data/quota.json`).
- For live numbers on one press of **Refresh data**, set up the free helper in `worker/README.md`. The API key stays in its secret storage, never in the page or this repo.

## Copyright
© 2026 Vatsal Patel. All rights reserved. See LICENSE.
