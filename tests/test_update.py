"""Offline tests: python3 -m unittest discover -s tests   (no API key needed)."""
import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SCRIPT = os.path.join(ROOT, "scripts", "update.py")
FIXTURE = os.path.join(HERE, "fixture.json")


def run(data, fixture=None, now=None, env=None):
    cmd = [sys.executable, SCRIPT, "--data", data]
    if fixture:
        cmd += ["--fixture", fixture]
    if now:
        cmd += ["--now", now]
    e = dict(os.environ, **(env or {}))
    return subprocess.run(cmd, capture_output=True, text=True, env=e)


def load(d, name):
    with open(os.path.join(d, name), encoding="utf-8") as f:
        return json.load(f)


class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.data = os.path.join(self.tmp, "data")

    def grown_fixture(self, add_views, add_subs):
        fx = json.load(open(FIXTURE, encoding="utf-8"))
        fx2 = copy.deepcopy(fx)
        for v in fx2["videos"]:
            v["statistics"]["viewCount"] = str(int(v["statistics"]["viewCount"]) + add_views)
        st = fx2["channel"]["statistics"]
        st["viewCount"] = str(int(st["viewCount"]) + add_views * len(fx2["videos"]))
        st["subscriberCount"] = str(int(st["subscriberCount"]) + add_subs)
        p = os.path.join(self.tmp, "fx2.json")
        with open(p, "w", encoding="utf-8") as f:
            json.dump(fx2, f)
        return p

    def test_first_run(self):
        r = run(self.data, FIXTURE, "2026-12-25T03:35:00Z")
        self.assertEqual(r.returncode, 0, r.stderr)
        L = load(self.data, "latest.json")
        self.assertEqual(L["channel"]["subscribers"], 2)
        self.assertEqual(len(L["videos"]), 17, "private video must be left out")
        self.assertEqual(L["formats"]["shorts"]["count"], 15)
        self.assertEqual(L["ypp"]["uploads_90_days"], 17)
        self.assertIsNone(L["gains"]["subscribers"]["24h"])
        I = load(self.data, "ideas.json")
        self.assertTrue(I["ideas"])
        self.assertTrue(I["subscribers"]["tips"])
        self.assertTrue(load(self.data, "status.json")["ok"])

    def test_history_and_gains(self):
        run(self.data, FIXTURE, "2026-12-25T03:35:00Z")
        run(self.data, self.grown_fixture(10, 3), "2026-12-26T04:00:00Z")
        L = load(self.data, "latest.json")
        self.assertEqual(L["gains"]["subscribers"]["24h"], 3)
        self.assertEqual(L["gains"]["views"]["24h"], 10 * 18)
        H = load(self.data, "history.json")
        self.assertEqual(len(H["channel"]), 2)
        jobs = [v for v in L["videos"] if v["title"].startswith("Steve Jobs")][0]
        self.assertEqual(jobs["gain_24h"], 10)
        self.assertEqual(len(H["videos"][jobs["id"]]), 2)

    def test_same_day_keeps_one_point_per_video(self):
        run(self.data, FIXTURE, "2026-12-25T03:35:00Z")
        run(self.data, FIXTURE, "2026-12-25T06:35:00Z")
        H = load(self.data, "history.json")
        self.assertEqual(len(H["channel"]), 2)
        self.assertTrue(all(len(rows) == 1 for rows in H["videos"].values()))

    def test_no_key_writes_status_and_succeeds(self):
        r = run(self.data, env={"YT_API_KEY": ""})
        self.assertEqual(r.returncode, 0)
        s = load(self.data, "status.json")
        self.assertFalse(s["ok"])
        self.assertIn("YT_API_KEY", s["message"])

    def test_key_not_in_output(self):
        fake = "AIzaFAKEKEYfortesting000000000000000"
        r = run(self.data, env={"YT_API_KEY": fake})  # fails to reach the API with a fake key
        self.assertNotIn(fake, r.stdout + r.stderr)
        for name in os.listdir(self.data):
            with open(os.path.join(self.data, name), encoding="utf-8") as f:
                self.assertNotIn(fake, f.read())

    def test_quota_counts_by_pacific_day(self):
        sys.path.insert(0, os.path.join(ROOT, "scripts"))
        import update
        p = os.path.join(self.tmp, "quota.json")
        t1 = update.parse_time("2026-12-25T07:30:00Z")  # 11:30 PM Dec 24 Pacific
        t2 = update.parse_time("2026-12-25T09:00:00Z")  # 1 AM Dec 25 Pacific
        update.update_quota(p, t1, 11, ok=True)
        update.update_quota(p, t1, 11, ok=True)
        q = update.update_quota(p, t2, 3, ok=False)
        self.assertEqual(q["limit"], 10000)
        self.assertEqual(q["days"]["2026-12-24"], {"workflow_units": 22, "runs": 2, "failed_runs": 0})
        self.assertEqual(q["days"]["2026-12-25"], {"workflow_units": 3, "runs": 1, "failed_runs": 1})

    def test_wobbling_counts_never_go_down(self):
        run(self.data, FIXTURE, now="2026-12-25T05:00:00Z")
        v1 = load(self.data, "latest.json")["channel"]["views"]
        lower = self.grown_fixture(-1, 0)  # YouTube answers one view lower on every video
        run(self.data, lower, now="2026-12-25T05:30:00Z")
        L = load(self.data, "latest.json")
        self.assertGreaterEqual(L["channel"]["views"], v1)
        pts = load(self.data, "history.json")["channel"]
        self.assertEqual([p["views"] for p in pts], sorted(p["views"] for p in pts))

    def test_runs_minutes_apart_keep_one_point(self):
        run(self.data, FIXTURE, now="2026-12-25T05:00:00Z")
        run(self.data, FIXTURE, now="2026-12-25T05:05:00Z")
        run(self.data, FIXTURE, now="2026-12-25T05:30:00Z")
        pts = load(self.data, "history.json")["channel"]
        self.assertEqual([p["t"][11:16] for p in pts], ["05:05", "05:30"])

    def test_audience_from_analytics_keeps_secrets_out(self):
        sys.path.insert(0, os.path.join(ROOT, "scripts"))
        import update, analytics, io, contextlib
        secret = "1//REFRESH_SECRET_FAKE"
        def fake_post(url, form):
            self.assertEqual(form["refresh_token"], secret)
            return {"access_token": "ya29.FAKE_ACCESS"}
        def fake_open(req):
            q = req.full_url
            if "dimensions=country" in q:
                return {"columnHeaders": [{"name": "country"}, {"name": "views"}, {"name": "estimatedMinutesWatched"}, {"name": "subscribersGained"}],
                        "rows": [["IN", 300, 900, 1], ["CA", 120, 400, 1]]}
            if "creatorContentType" in q:
                return {"columnHeaders": [{"name": "creatorContentType"}, {"name": "views"}], "rows": [["SHORTS", 480], ["VIDEO_ON_DEMAND", 20]]}
            return {"columnHeaders": [{"name": "estimatedMinutesWatched"}], "rows": [[1500]]}
        analytics._post, analytics._open = fake_post, fake_open
        os.makedirs(self.data, exist_ok=True)
        env = {"GOOGLE_CLIENT_ID": "id.apps.googleusercontent.com", "GOOGLE_CLIENT_SECRET": "GOCSPX-FAKE", "GOOGLE_REFRESH_TOKEN": secret}
        old = {k: os.environ.get(k) for k in env}
        os.environ.update(env)
        try:
            cfg = {}
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                res = update.update_audience(self.data, update.parse_time("2026-12-25T06:00:00Z"), cfg)
        finally:
            for k, v in old.items():
                os.environ.pop(k) if v is None else os.environ.__setitem__(k, v)
        self.assertEqual(res["countries_90_days"][0]["code"], "IN")
        self.assertEqual(res["watch_hours_12_months"], 25.0)
        self.assertEqual(res["shorts_views_90_days"], 480)
        self.assertEqual(cfg["studio_numbers"]["watch_hours_12_months"], 25.0)
        saved = open(os.path.join(self.data, "audience.json")).read()
        for s in (secret, "GOCSPX-FAKE", "ya29.FAKE_ACCESS"):
            self.assertNotIn(s, saved)
            self.assertNotIn(s, out.getvalue())


if __name__ == "__main__":
    unittest.main()
