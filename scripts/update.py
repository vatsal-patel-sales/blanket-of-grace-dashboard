#!/usr/bin/env python3
"""Fetch public YouTube channel stats and write the website's data files.

Uses only the Python standard library, so GitHub Actions needs no installs.

  YT_API_KEY=... python3 scripts/update.py          # live run (GitHub Actions)
  python3 scripts/update.py --fixture tests/fixture.json --data /tmp/preview/data
                                                      # offline test with sample data

Writes into the data folder:
  latest.json   - channel + every public video, with gains over 24h / 7d / 28d
  history.json  - channel snapshots per run and one point per video per day
  ideas.json    - ranked next-video ideas (see ideas.py)
  status.json   - whether the last run worked, and why not if it didn't
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ideas as ideas_engine  # noqa: E402
import analytics  # noqa: E402

API = "https://www.googleapis.com/youtube/v3/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_CHANNEL_POINTS = 4000


def utcnow():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def iso(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(s):
    return dt.datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=dt.timezone.utc)


def parse_duration(s):
    """ISO 8601 duration like PT1H2M3S -> seconds."""
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", s or "")
    if not m:
        return 0
    d, h, mi, se = (int(x) if x else 0 for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + se


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save_json(path, obj, compact=False):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        if compact:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


class ApiError(Exception):
    pass


class LiveApi:
    def __init__(self, key):
        self.key = key
        self.calls = 0

    def get(self, endpoint, **params):
        params["key"] = self.key
        url = API + endpoint + "?" + urllib.parse.urlencode(params)
        self.calls += 1
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            try:
                body = json.load(e)
                msg = body.get("error", {}).get("message", str(e))
                reason = (body.get("error", {}).get("errors") or [{}])[0].get("reason", "")
            except ValueError:
                msg, reason = str(e), ""
            raise ApiError(f"{endpoint}: {msg} ({reason})".strip()) from None

    def is_short(self, video_id):
        """youtube.com/shorts/ID answers 200 for a Short and redirects otherwise."""
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k):
                return None
        opener = urllib.request.build_opener(NoRedirect)
        req = urllib.request.Request(f"https://www.youtube.com/shorts/{video_id}", method="HEAD",
                                     headers={"User-Agent": "Mozilla/5.0 channel-dashboard"})
        try:
            with opener.open(req, timeout=15) as r:
                return r.status == 200
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308):
                return False
            return None
        except Exception:
            return None


class FixtureApi:
    """Answers like the API, from a saved JSON file, for offline tests."""

    def __init__(self, path):
        self.f = load_json(path, None)
        if self.f is None:
            raise SystemExit(f"Can't read fixture {path}")
        self.calls = 0

    def get(self, endpoint, **params):
        self.calls += 1
        f = self.f
        if endpoint == "channels":
            return {"items": [f["channel"]]}
        if endpoint == "playlistItems":
            ids = [v["id"] for v in f["videos"]]
            return {"items": [{"contentDetails": {"videoId": i}} for i in ids]}
        if endpoint == "videos":
            want = params["id"].split(",")
            return {"items": [v for v in f["videos"] if v["id"] in want]}
        if endpoint == "commentThreads":
            c = f.get("comments", {}).get(params["videoId"])
            if c is None:
                raise ApiError("commentThreads: comments disabled (commentsDisabled)")
            return {"items": [{"snippet": {"topLevelComment": {"snippet": x}}} for x in c]}
        raise ApiError("unknown endpoint " + endpoint)

    def is_short(self, video_id):
        return self.f.get("shorts", {}).get(video_id)


def fetch(api, cfg, previous):
    handle = (cfg.get("channel_handle") or "").strip()
    cid = (cfg.get("channel_id") or "").strip()
    part = "snippet,statistics,contentDetails"
    if cid:
        res = api.get("channels", part=part, id=cid)
    elif handle:
        res = api.get("channels", part=part, forHandle=handle.lstrip("@"))
    else:
        raise ApiError("Set channel_handle or channel_id in config.json")
    if not res.get("items"):
        raise ApiError(f"No channel found for {cid or handle}. Check config.json.")
    ch = res["items"][0]
    uploads = ch["contentDetails"]["relatedPlaylists"]["uploads"]

    ids, token = [], None
    while True:
        kw = dict(part="contentDetails", playlistId=uploads, maxResults=50)
        if token:
            kw["pageToken"] = token
        page = api.get("playlistItems", **kw)
        ids += [it["contentDetails"]["videoId"] for it in page.get("items", [])]
        token = page.get("nextPageToken")
        if not token or len(ids) >= 2000:
            break

    raw = []
    for i in range(0, len(ids), 50):
        r = api.get("videos", part="snippet,statistics,contentDetails,status", id=",".join(ids[i:i + 50]))
        raw += r.get("items", [])

    prev_short = {v["id"]: v.get("is_short") for v in previous.get("videos", [])}
    videos = []
    for v in raw:
        st = v.get("status", {})
        if st.get("privacyStatus", "public") != "public":
            continue
        sec = parse_duration(v.get("contentDetails", {}).get("duration"))
        short = prev_short.get(v["id"])
        if short is None and sec <= 180:
            short = api.is_short(v["id"])
        if short is None:
            short = 0 < sec <= 180  # fallback when the check can't run
        s = v.get("statistics", {})
        sn = v["snippet"]
        thumbs = sn.get("thumbnails", {})
        thumb = (thumbs.get("medium") or thumbs.get("high") or thumbs.get("default") or {}).get("url", "")
        videos.append({
            "id": v["id"],
            "title": sn.get("title", ""),
            "published": sn.get("publishedAt", ""),
            "duration_s": sec,
            "is_short": bool(short),
            "views": int(s.get("viewCount", 0)),
            "likes": int(s["likeCount"]) if "likeCount" in s else None,
            "comments": int(s["commentCount"]) if "commentCount" in s else None,
            "tags": sn.get("tags", [])[:15],
            "thumb": thumb,
        })
    videos.sort(key=lambda x: x["published"], reverse=True)

    # YouTube's view counts wobble for a few minutes after views come in (different servers answer
    # with slightly different numbers), so a count could go 360 -> 340 -> 367. Views never really go
    # down, so keep the highest count already seen for each video.
    seen = {v["id"]: v.get("views") or 0 for v in (previous or {}).get("videos", [])}
    for v in videos:
        v["views"] = max(v["views"], seen.get(v["id"], 0))

    st = ch.get("statistics", {})
    channel = {
        "id": ch["id"],
        "title": ch["snippet"].get("title", ""),
        "handle": ch["snippet"].get("customUrl", handle),
        "description": ch["snippet"].get("description", ""),
        "avatar": ((ch["snippet"].get("thumbnails") or {}).get("medium") or {}).get("url", ""),
        "subscribers": None if st.get("hiddenSubscriberCount") else int(st.get("subscriberCount", 0)),
        "views": int(st.get("viewCount", 0)),
        "video_count": int(st.get("videoCount", 0)),
    }
    # YouTube updates the channel's total view count more slowly than each video's count,
    # so use whichever is higher and keep the reported one too.
    channel["views_reported"] = channel["views"]
    channel["views"] = max(channel["views"], sum(v["views"] for v in videos))

    comments = []
    n = int(cfg.get("comments_from_top_videos", 8) or 0)
    top = sorted([v for v in videos if (v["comments"] or 0) > 0], key=lambda v: v["views"], reverse=True)[:n]
    for v in top:
        try:
            r = api.get("commentThreads", part="snippet", videoId=v["id"], maxResults=20,
                        order="relevance", textFormat="plainText")
        except ApiError:
            continue
        for it in r.get("items", []):
            c = it["snippet"]["topLevelComment"]["snippet"]
            comments.append({
                "video_id": v["id"],
                "video_title": v["title"],
                "text": (c.get("textDisplay") or "")[:400],
                "likes": int(c.get("likeCount", 0)),
                "published": c.get("publishedAt", ""),
            })
    return channel, videos, comments


def point_before(points, when, key="t"):
    """Latest point at or before `when` (points sorted oldest first)."""
    best = None
    for p in points:
        if parse_time(p[key]) <= when:
            best = p
        else:
            break
    return best


def update_history(hist, now, channel, videos):
    shorts_views = sum(v["views"] for v in videos if v["is_short"])
    long_views = sum(v["views"] for v in videos if not v["is_short"])
    pts = hist.setdefault("channel", [])
    # Several updates can run minutes apart (for example after each code change). Keep one chart
    # point per 15 minutes by replacing a point that is newer than that.
    if pts and (now - parse_time(pts[-1]["t"])) < dt.timedelta(minutes=15):
        pts.pop()
    pts.append({
        "t": iso(now),
        "subs": channel["subscribers"],
        "views": channel["views"],
        "videos": channel["video_count"],
        "shorts_views": shorts_views,
        "long_views": long_views,
    })
    hist["channel"] = hist["channel"][-MAX_CHANNEL_POINTS:]
    # YouTube's channel total lags behind the per-video counts; never chart less than their sum.
    for p in hist["channel"]:
        total = (p.get("shorts_views") or 0) + (p.get("long_views") or 0)
        if p.get("views") is not None and p["views"] < total:
            p["views"] = total
    # Smooth out wobble already saved: views on the chart never go down from one point to the next.
    best = 0
    for p in hist["channel"]:
        if p.get("views") is not None:
            best = max(best, p["views"])
            p["views"] = best
    day = now.strftime("%Y-%m-%d")
    vh = hist.setdefault("videos", {})
    for v in videos:
        rows = vh.setdefault(v["id"], [])
        row = [day, v["views"], v["likes"], v["comments"]]
        if rows and rows[-1][0] == day:
            rows[-1] = row
        else:
            rows.append(row)
    return hist


def gains(hist, now, field):
    pts = hist.get("channel", [])
    cur = pts[-1].get(field) if pts else None
    out = {}
    for label, delta in (("24h", dt.timedelta(hours=24)), ("7d", dt.timedelta(days=7)),
                         ("28d", dt.timedelta(days=28)), ("90d", dt.timedelta(days=90))):
        p = point_before(pts, now - delta)
        out[label] = (cur - p[field]) if (p and cur is not None and p.get(field) is not None) else None
    return out


def video_gain(rows, now, days):
    if not rows:
        return None
    target = (now - dt.timedelta(days=days)).strftime("%Y-%m-%d")
    base = None
    for r in rows:
        if r[0] <= target:
            base = r
    return rows[-1][1] - base[1] if base else None


def build_latest(now, cfg, channel, videos, comments, hist):
    first = hist["channel"][0]["t"] if hist.get("channel") else iso(now)
    for v in videos:
        rows = hist["videos"].get(v["id"], [])
        pub = parse_time(v["published"]) if v["published"] else now
        age = max((now - pub).total_seconds() / 86400, 1 / 24)
        v["age_days"] = round(age, 2)
        v["views_per_day"] = round(v["views"] / max(age, 1), 2)
        v["gain_24h"] = video_gain(rows, now, 1)
        v["gain_7d"] = video_gain(rows, now, 7)
        # A video newer than the window gained all its views inside it.
        if v["gain_7d"] is None and age <= 7:
            v["gain_7d"] = v["views"]
        v["gain_7d_known"] = v["gain_7d"] is not None
    cutoff90 = now - dt.timedelta(days=90)
    recent_uploads = [v for v in videos if v["published"] and parse_time(v["published"]) >= cutoff90]
    shorts = [v for v in videos if v["is_short"]]
    longs = [v for v in videos if not v["is_short"]]
    sg = gains(hist, now, "shorts_views")
    shorts_recent_lower = sum(v["views"] for v in shorts if v["published"] and parse_time(v["published"]) >= cutoff90)
    shorts_90 = {"value": sg["90d"], "method": "history"} if sg["90d"] is not None else \
        {"value": shorts_recent_lower, "method": "lower_bound"}

    def fmt_stats(vs):
        n = len(vs)
        tot = sum(v["views"] for v in vs)
        vpd = sorted(v["views_per_day"] for v in vs)
        med = vpd[n // 2] if n % 2 else (sum(vpd[n // 2 - 1:n // 2 + 1]) / 2 if n else 0)
        likes = sum(v["likes"] or 0 for v in vs)
        return {"count": n, "views": tot, "avg_views": round(tot / n, 1) if n else 0,
                "median_views_per_day": round(med, 2), "likes": likes,
                "like_rate": round(likes / tot, 4) if tot else None}

    return {
        "generated_at": iso(now),
        "history_since": first,
        "channel": channel,
        "gains": {"subscribers": gains(hist, now, "subs"), "views": gains(hist, now, "views")},
        "formats": {"shorts": fmt_stats(shorts), "long": fmt_stats(longs)},
        "ypp": {
            "subscribers": channel["subscribers"],
            "uploads_90_days": len(recent_uploads),
            "shorts_views_90_days": shorts_90,
            "studio": cfg.get("studio_numbers", {}),
            "thresholds": cfg.get("ypp", {}),
        },
        "last_upload": videos[0]["published"] if videos else None,
        "videos": videos,
        "comments": comments,
    }


def fmt(n):
    return "–" if n is None else f"{n:,}"


def gain_txt(g):
    if g is None:
        return "not enough history yet"
    return f"{'+' if g >= 0 else ''}{g:,}"


def pct(cur, goal):
    if cur is None or not goal:
        return "?"
    p = cur / goal * 100
    return "done" if p >= 100 else ("under 0.01%" if 0 < p < 0.01 else f"{p:.2f}%" if p < 1 else f"{p:.0f}%")


def write_report(path, latest, ideas, tz_name):
    """A Markdown page GitHub shows when you open the data folder, so the numbers
    can be read even while the repository is private and the website is off."""
    try:
        from zoneinfo import ZoneInfo
        local = parse_time(latest["generated_at"]).astimezone(ZoneInfo(tz_name or "UTC"))
        when = local.strftime("%b %d, %Y at %I:%M %p ") + (tz_name or "UTC")
    except Exception:
        when = latest["generated_at"]
    ch, g, y = latest["channel"], latest["gains"], latest["ypp"]
    th, st = y.get("thresholds", {}), y.get("studio", {}) or {}
    sh, lo = latest["formats"]["shorts"], latest["formats"]["long"]
    sv = y["shorts_views_90_days"]["value"] if st.get("shorts_views_90_days") is None else st["shorts_views_90_days"]
    wh = st.get("watch_hours_12_months")
    L = [f"# {ch['title']}: channel report", "", f"Updated {when}. This page refreshes every 3 hours.", "",
         "## Channel", "",
         "| | Now | Last 24 h | Last 7 days |", "|---|---|---|---|",
         f"| Subscribers | {fmt(ch['subscribers'])} | {gain_txt(g['subscribers']['24h'])} | {gain_txt(g['subscribers']['7d'])} |",
         f"| Views | {fmt(ch['views'])} | {gain_txt(g['views']['24h'])} | {gain_txt(g['views']['7d'])} |",
         "", f"{sh['count']} Shorts ({fmt(sh['views'])} views) and {lo['count']} long videos ({fmt(lo['views'])} views). "
         f"{y['uploads_90_days']} public uploads in the last 90 days.", ""]
    e, f = th.get("early", {}), th.get("full", {})
    if e:
        L += ["## Road to monetization", "",
              "| Need | You | Early tier | Full tier |", "|---|---|---|---|",
              f"| Subscribers | {fmt(ch['subscribers'])} | {fmt(e.get('subscribers'))} ({pct(ch['subscribers'], e.get('subscribers'))}) | "
              f"{fmt(f.get('subscribers'))} ({pct(ch['subscribers'], f.get('subscribers'))}) |",
              f"| Uploads, last 90 days | {y['uploads_90_days']} | {e.get('uploads_90_days')} ({pct(y['uploads_90_days'], e.get('uploads_90_days'))}) | – |",
              f"| Watch hours, 12 months | {fmt(wh) if wh is not None else 'in Studio'} | {fmt(e.get('watch_hours_12_months'))} | {fmt(f.get('watch_hours_12_months'))} |",
              f"| or Shorts views, 90 days | {fmt(sv)} | {fmt(e.get('shorts_views_90_days'))} ({pct(sv, e.get('shorts_views_90_days'))}) | "
              f"{fmt(f.get('shorts_views_90_days'))} |", "",
              "Watch hours only show in YouTube Studio; type them into config.json to see them here.", ""]
    vids = sorted(latest["videos"], key=lambda v: v["views"], reverse=True)[:10]
    L += ["## Top 10 videos", "", "| Video | Type | Views | +7 days | Likes |", "|---|---|---|---|---|"]
    for v in vids:
        t = v["title"].replace("|", "/")
        L.append(f"| [{t}](https://youtu.be/{v['id']}) | {'Short' if v['is_short'] else 'Long'} | {fmt(v['views'])} | "
                 f"{'–' if v['gain_7d'] is None else fmt(v['gain_7d'])} | {fmt(v['likes'])} |")
    L += ["", "## Next video ideas", ""]
    if ideas.get("note"):
        L += [f"_{ideas['note']}_", ""]
    for i, idea in enumerate(ideas["ideas"][:8], 1):
        plan = f" (in your plan: {idea['already_planned']})" if idea.get("already_planned") else ""
        L.append(f"{i}. **{idea['title']}** · {idea['format']} · score {idea['score']}{plan}  ")
        L.append(f"   {idea['why']}")
    subs = ideas.get("subscribers") or {}
    if subs.get("tips"):
        L += ["", "## Turn viewers into subscribers", ""]
        if subs.get("subs_per_1000_views") is not None:
            L += [f"About {subs['subs_per_1000_views']} subscribers per 1,000 views right now.", ""]
        for t in subs["tips"][:5]:
            L.append(f"- **{t['title']}**: {t['why']}")
            for h in t["how"]:
                L.append(f"  - {h}")
    qs = [c for c in latest.get("comments", []) if "?" in c["text"]][:5]
    if qs:
        L += ["", "## What viewers are asking", ""]
        for c in qs:
            txt = re.sub(r"[\[\]<>`*_#|!]", "", " ".join(c["text"].split()))[:200]
            L.append(f"- \"{txt}\" (on {c['video_title'].replace('|', '/')})")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(L) + "\n")


QUOTA_LIMIT = 10_000  # YouTube Data API default daily quota, in units


def pacific_day(now):
    """YouTube's quota day starts at midnight Pacific time."""
    try:
        from zoneinfo import ZoneInfo
        return now.astimezone(ZoneInfo("America/Los_Angeles")).date().isoformat()
    except Exception:  # no tz database: Pacific is UTC-8 or UTC-7, so UTC-8 is close enough
        return (now - dt.timedelta(hours=8)).date().isoformat()


def update_quota(path, now, units, ok):
    """Add this run's units to today's total. Every call this script makes (channels, playlistItems,
    videos, commentThreads) costs 1 unit; the Shorts check is a plain web request and costs none.
    This is our own count: the API does not tell anyone how much quota is left."""
    q = load_json(path, {})
    days = q.get("days", {})
    d = days.setdefault(pacific_day(now), {"workflow_units": 0, "runs": 0, "failed_runs": 0})
    d["workflow_units"] += units
    d["runs"] += 1
    if not ok:
        d["failed_runs"] += 1
    keep = sorted(days)[-30:]
    q = {"limit": QUOTA_LIMIT, "resets": "midnight Pacific time", "updated_at": iso(now), "last_run_units": units,
         "days": {k: days[k] for k in keep}}
    save_json(path, q)
    return q


def update_audience(data_dir, now, cfg):
    """Viewer countries and real watch hours from YouTube Analytics, when the one-time Google
    sign-in is set up (three GitHub secrets). Anything that fails is skipped, so the rest of the
    update always goes on. Fills the monetization rings with YouTube's own numbers."""
    creds = [os.environ.get(k, "").strip() for k in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN")]
    path = os.path.join(data_dir, "audience.json")
    if not all(creds):
        return load_json(path, None)
    try:
        res = analytics.fetch(analytics.Client(*creds), now.date())
    except analytics.AnalyticsError as e:
        res = {"errors": [str(e)], "sign_in_failed": True}
    old = load_json(path, {}) or {}
    for k in ("countries_90_days", "countries_lifetime", "watch_hours_12_months", "shorts_views_90_days"):
        if k not in res and k in old:  # keep the last good numbers for anything that failed this time
            res[k] = old[k]
    res["at"] = iso(now)
    save_json(path, res)
    if res.get("errors"):
        print("::warning::YouTube Analytics:", "; ".join(res["errors"]))
    studio = dict(cfg.get("studio_numbers") or {})
    if res.get("watch_hours_12_months") is not None and studio.get("watch_hours_12_months") is None:
        studio["watch_hours_12_months"] = res["watch_hours_12_months"]
        studio["shorts_views_90_days"] = res.get("shorts_views_90_days")
        studio["as_of"] = "YouTube Analytics, " + now.strftime("%b %d, %Y")
        cfg["studio_numbers"] = studio
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.join(ROOT, "data"))
    ap.add_argument("--config", default=os.path.join(ROOT, "config.json"))
    ap.add_argument("--fixture", help="offline test: answer API calls from this file")
    ap.add_argument("--now", help="pretend the time is this ISO time (tests)")
    a = ap.parse_args()

    os.makedirs(a.data, exist_ok=True)
    cfg = load_json(a.config, {})
    now = parse_time(a.now) if a.now else utcnow()
    status_path = os.path.join(a.data, "status.json")

    if a.fixture:
        api = FixtureApi(a.fixture)
    else:
        key = os.environ.get("YT_API_KEY", "").strip()
        if not key:
            save_json(status_path, {"ok": False, "at": iso(now), "message":
                      "No API key yet. Add a repository secret named YT_API_KEY (see SETUP.md), then run the workflow again."})
            print("YT_API_KEY is not set; wrote status.json and stopped.")
            return 0
        api = LiveApi(key)

    previous = load_json(os.path.join(a.data, "latest.json"), {})
    try:
        channel, videos, comments = fetch(api, cfg, previous)
    except (ApiError, urllib.error.URLError, OSError) as e:
        # Keep the last good data on the site; just report the problem.
        save_json(status_path, {"ok": False, "at": iso(now), "message": str(e)})
        if not a.fixture:
            update_quota(os.path.join(a.data, "quota.json"), now, api.calls, ok=False)
        # An ::error:: line shows on the GitHub run page; the site still deploys with the old data.
        print("::error::Update failed:", e)
        return 0

    hist = load_json(os.path.join(a.data, "history.json"), {"channel": [], "videos": {}})
    hist = update_history(hist, now, channel, videos)
    audience = update_audience(a.data, now, cfg)
    latest = build_latest(now, cfg, channel, videos, comments, hist)
    ideas = ideas_engine.generate(latest, cfg, now)
    ideas["subscribers"] = ideas_engine.subscriber_tips(latest, now)

    save_json(os.path.join(a.data, "history.json"), hist, compact=True)
    save_json(os.path.join(a.data, "latest.json"), latest)
    save_json(os.path.join(a.data, "ideas.json"), ideas)
    write_report(os.path.join(a.data, "README.md"), latest, ideas, cfg.get("timezone"))
    if not a.fixture:
        update_quota(os.path.join(a.data, "quota.json"), now, api.calls, ok=True)
    save_json(status_path, {"ok": True, "at": iso(now), "api_calls": api.calls,
                            "sample": bool(a.fixture),
                            "message": "Sample data for testing, not live numbers." if a.fixture else "Updated."})
    print(f"OK: {channel['title']} | subs {channel['subscribers']} | views {channel['views']} | "
          f"{len(videos)} public videos | {len(ideas['ideas'])} ideas | {api.calls} API calls")
    return 0


if __name__ == "__main__":
    sys.exit(main())
