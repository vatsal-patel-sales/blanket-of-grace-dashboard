"""YouTube Analytics for the dashboard: where viewers watch from, and real watch hours.

Uses a one-time Google sign-in saved as three GitHub secrets (see SETUP.md, "Viewer countries"):
GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN. Read-only access
(yt-analytics.readonly). None of them is ever printed, saved to data/ or sent to the page.
Only totals per country are saved; YouTube never gives out who the viewers are.
"""
import datetime as dt
import json
import urllib.error
import urllib.parse
import urllib.request

TOKEN_URL = "https://oauth2.googleapis.com/token"
REPORTS_URL = "https://youtubeanalytics.googleapis.com/v2/reports"


class AnalyticsError(Exception):
    pass


def _post(url, form):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(form).encode(), method="POST",
                                 headers={"Content-Type": "application/x-www-form-urlencoded"})
    return _open(req)


def _open(req):
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            body = json.load(e)
            err = body.get("error")
            reason = err if isinstance(err, str) else (err or {}).get("status") or (err or {}).get("message", "")
        except ValueError:
            reason = ""
        # Short reason only: never echo request details, which hold the tokens.
        raise AnalyticsError(f"HTTP {e.code} {str(reason)[:80]}".strip()) from None
    except urllib.error.URLError as e:
        raise AnalyticsError(f"network error ({e.reason})") from None


class Client:
    def __init__(self, client_id, client_secret, refresh_token):
        self._creds = (client_id, client_secret, refresh_token)
        self._token = None

    def __repr__(self):  # keep the secrets out of any printed traceback
        return "<analytics.Client>"

    def token(self):
        if not self._token:
            cid, secret, refresh = self._creds
            try:
                r = _post(TOKEN_URL, {"client_id": cid, "client_secret": secret,
                                           "refresh_token": refresh, "grant_type": "refresh_token"})
            except AnalyticsError as e:
                raise AnalyticsError(f"Google sign-in failed ({e}). Check that the client ID, client secret "
                                     "and refresh token all come from the same OAuth client.") from None
            self._token = r.get("access_token")
            if not self._token:
                raise AnalyticsError("Google sign-in didn't give an access token")
        return self._token

    def report(self, **params):
        params = {"ids": "channel==MINE", **params}
        url = REPORTS_URL + "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"Authorization": "Bearer " + self.token()})
        return _open(req)


def rows(res):
    cols = [h["name"] for h in res.get("columnHeaders", [])]
    return [dict(zip(cols, r)) for r in res.get("rows") or []]


def fetch(client, today):
    """Returns the audience record saved as data/audience.json."""
    d = lambda days: (today - dt.timedelta(days=days)).isoformat()
    end = today.isoformat()
    client.token()  # sign in first: if Google says no, stop here with one clear error
    out = {"errors": []}

    def safe(key, fn):
        try:
            out[key] = fn()
        except AnalyticsError as e:
            out["errors"].append(f"{key}: {e}")

    def countries(start):
        res = client.report(startDate=start, endDate=end, dimensions="country",
                            metrics="views,estimatedMinutesWatched,subscribersGained", sort="-views", maxResults=50)
        return [{"code": r["country"], "views": int(r.get("views") or 0),
                 "minutes": int(r.get("estimatedMinutesWatched") or 0),
                 "subs_gained": int(r.get("subscribersGained") or 0)} for r in rows(res)]

    safe("countries_90_days", lambda: countries(d(90)))
    safe("countries_lifetime", lambda: countries("2005-02-14"))

    def watch_hours():
        res = client.report(startDate=d(365), endDate=end, metrics="estimatedMinutesWatched")
        r = rows(res)
        return round((r[0].get("estimatedMinutesWatched") or 0) / 60, 1) if r else 0.0

    safe("watch_hours_12_months", watch_hours)

    def shorts_views():
        res = client.report(startDate=d(90), endDate=end, dimensions="creatorContentType", metrics="views")
        return sum(int(r.get("views") or 0) for r in rows(res) if str(r.get("creatorContentType", "")).upper() == "SHORTS")

    safe("shorts_views_90_days", shorts_views)
    return out
