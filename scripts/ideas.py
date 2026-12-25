"""Rank next-video ideas from the channel's own numbers, with simple rules.

No paid AI: every idea comes from a rule below, and its "why" quotes the real
numbers it was built from, so you can check it against YouTube Studio.

Rules
  1. Double down   - your strongest videos right now get a follow-up
                     (a long version of a top Short, Shorts cut from a top long video, a next Part).
  2. Topics        - words that show up in titles doing better than your usual video.
  3. Title style   - title patterns (questions, numbers, "Why/How"...) that beat the rest.
  4. Viewers ask   - questions in public comments on your top videos.
  5. Repackage     - older videos below your usual, worth a new title or thumbnail.
  6. Rhythm        - days since your last upload, and the 3-uploads-in-90-days YPP rule.
  7. Funnel        - point Shorts viewers at a long video (watch hours count for YPP).
"""
import datetime as dt
import math
import re

STOP = set("""a an and are as at be by for from has have he her his how i in into is it its me my
not of on or our she so that the their them they this to was we were what when where which who why
will with you your yours do does did can could should would than then there here just about after
before over under again very more most all any some no yes one two three four five six seven
eight nine ten first last new full part video short shorts official ft feat vs know this too also""".split())

PATTERNS = [
    ("question", "ask a question (end with ?)", lambda t: t.strip().endswith("?")),
    ("number", "have a number in them", lambda t: bool(re.search(r"\d", t))),
    ("why_how", "start with Why or How", lambda t: bool(re.match(r"\s*(why|how)\b", t, re.I))),
    ("short_title", "are short (under 45 characters)", lambda t: len(t) < 45),
]


def parse_time(s):
    return dt.datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=dt.timezone.utc)


def words(title):
    return [w for w in re.findall(r"[a-z0-9][a-z0-9'\-]*", title.lower().replace("’", "'"))
            if w not in STOP and len(w) > 2 and not w.isdigit()]


def terms(title):
    w = words(title)
    out = set(w)
    out.update(" ".join(p) for p in zip(w, w[1:]))
    return out


def median(xs):
    xs = sorted(xs)
    n = len(xs)
    if not n:
        return 0.0
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def recent_rate(v):
    """Views per day lately: the last 7 days if we have them, else since upload."""
    if v.get("gain_7d_known") and v.get("age_days", 0) > 7:
        return v["gain_7d"] / 7
    return v["views_per_day"]


def fnum(x):
    if x is None:
        return "?"
    if isinstance(x, float) and not x.is_integer():
        return f"{x:,.1f}"
    return f"{int(x):,}"


def score_from_lift(lift, bonus=0):
    s = 45 + 12 * math.log2(max(lift, 0.05)) + bonus
    return int(max(5, min(95, round(s))))


def generate(latest, cfg, now):
    vids = [v for v in latest.get("videos", []) if v.get("title")]
    out = []
    uploaded = [terms(v.get("title", "")) for v in latest.get("videos", [])]

    def is_uploaded(pt):
        # A planned title that is already on the channel is no longer "in your plan".
        return any(len(pt & u) / max(len(pt | u), 1) >= 0.5 for u in uploaded)

    planned = [(t, terms(t)) for t in cfg.get("planned_titles", []) if not is_uploaded(terms(t))]
    total_views = sum(v["views"] for v in vids)
    try:
        hist_days = (now - parse_time(latest["history_since"])).days
    except (KeyError, ValueError):
        hist_days = 0

    for v in vids:
        v["_rate"] = recent_rate(v)
    def usual(xs):
        # The median, unless most videos have almost no views; then the average, so one hit
        # doesn't look 50 times better than "usual".
        if not xs:
            return 0.0
        return max(median(xs), sum(xs) / len(xs) / 2)

    base = {
        True: usual([v["_rate"] for v in vids if v["is_short"]]),
        False: usual([v["_rate"] for v in vids if not v["is_short"]]),
    }

    def lift(v):
        return (v["_rate"] + 1) / (base[v["is_short"]] + 1)

    for v in vids:
        v["_lift"] = lift(v)

    # Terms that appear in most titles (like the channel's main subject) tell us nothing.
    # Counted over your videos and your planned titles together.
    corpus = [v["title"] for v in vids] + [t for t, _ in planned]
    counts = {}
    for title in corpus:
        for t in terms(title):
            counts[t] = counts.get(t, 0) + 1
    common = {t for t, c in counts.items() if len(corpus) >= 4 and c / len(corpus) > 0.25}

    def key_terms(title):
        ts = [t for t in terms(title) if t not in common]
        bigrams = [t for t in ts if " " in t]
        uni_in_bi = {w for b in bigrams for w in b.split()}
        return bigrams + [t for t in ts if " " not in t and t not in uni_in_bi]

    def planned_match(ts):
        ts = set(ts)
        ts |= {w for t in ts if " " in t for w in t.split()}
        ts -= common
        best = None
        for title, pts in planned:
            pts = pts - common
            shared = ts & pts
            if not shared or not any(" " in s for s in shared):
                continue
            j = len(shared) / len(ts | pts)
            if j >= 0.25 and (best is None or j > best[0]):
                best = (j, title)
        return best[1] if best else None

    def add(kind, title, fmt, score, why, based_on=None, subject_terms=()):
        plan = planned_match(subject_terms) if subject_terms else None
        if plan:
            score = max(5, score - 15)
        out.append({"kind": kind, "title": title, "format": fmt, "score": score, "why": why,
                    "based_on": based_on, "already_planned": plan})

    rate_unit = lambda v: "Shorts" if v["is_short"] else "long videos"  # noqa: E731

    # 1. Double down on what is working now.
    ranked = sorted([v for v in vids if v["views"] >= 5], key=lambda v: (v["_lift"], v["views"]), reverse=True)
    for v in ranked[:3]:
        if v["_lift"] < 1.05:
            break
        ev = (f"“{v['title']}” has {fnum(v['views'])} views, about {fnum(round(v['_rate'], 1))} a day, "
              f"against a usual {fnum(round(base[v['is_short']], 1))} a day for your {rate_unit(v)}.")
        kt = key_terms(v["title"])
        if v["is_short"]:
            add("double_down", f"Long video: the full story behind “{v['title']}”", "Long video",
                score_from_lift(v["_lift"], 8),
                ev + " A long version turns that interest into watch hours, which count toward YPP.",
                v["id"], kt)
            add("double_down", f"Follow-up Short on the same subject as “{v['title']}”", "Short",
                score_from_lift(v["_lift"], 2),
                ev + " Same subject, new angle, while viewers are still finding it.", v["id"], kt)
        else:
            m = re.search(r"part\s*(\d+)", v["title"], re.I)
            if m:
                add("double_down", f"Part {int(m.group(1)) + 1} of “{v['title']}”", "Long video",
                    score_from_lift(v["_lift"], 6), ev + " A next part gives these viewers somewhere to go.",
                    v["id"], kt)
            add("double_down", f"Cut 3 Shorts from “{v['title']}”", "Short",
                score_from_lift(v["_lift"], 4),
                ev + " Shorts from its strongest moments can bring new viewers back to it.", v["id"], kt)

    # 2. Topics that beat the channel's usual.
    topic = {}
    for v in vids:
        for t in key_terms(v["title"]):
            topic.setdefault(t, []).append(v)
    scored = []
    for t, vs in topic.items():
        if len(vs) < 2:
            continue
        others = [v for v in vids if v not in vs]
        if not others:
            continue
        l_in = sum(v["_lift"] for v in vs) / len(vs)
        l_out = sum(v["_lift"] for v in others) / len(others)
        rel = l_in / l_out if l_out else 1
        if rel > 1.15:
            scored.append((rel, t, vs))
    seen_sets = []
    for rel, t, vs in sorted(scored, key=lambda x: x[0], reverse=True):
        ids = {v["id"] for v in vs}
        if ids in seen_sets:
            continue
        seen_sets.append(ids)
        if len(seen_sets) > 3:
            break
        views = sum(v["views"] for v in vs)
        best = max(vs, key=lambda v: v["_lift"])
        add("topic", f"More about “{t}”", "Short or long",
            score_from_lift(rel, 0),
            f"{len(vs)} videos mention “{t}” and do {rel:.1f}x your usual, with {fnum(views)} views together. "
            f"Best one: “{best['title']}”.", best["id"], [t])

    # 3. Title style.
    best_pat = None
    for key, label, test in PATTERNS:
        yes = [v for v in vids if test(v["title"])]
        no = [v for v in vids if not test(v["title"])]
        if len(yes) < 2 or len(no) < 2:
            continue
        a = sum(v["_lift"] for v in yes) / len(yes)
        b = sum(v["_lift"] for v in no) / len(no)
        if b and a / b > 1.2 and (best_pat is None or a / b > best_pat[0]):
            best_pat = (a / b, label, len(yes), len(no))
    if best_pat:
        rel, label, ny, nn = best_pat
        add("packaging", f"Title style that works for you: titles that {label}", "Any",
            score_from_lift(rel, -8),
            f"Your {ny} titles that {label} average {rel:.1f}x the views per day of the other {nn}. "
            f"Try it on the next upload.")

    # 4. Viewer questions.
    qs = []
    for c in latest.get("comments", []):
        txt = " ".join(c["text"].split())
        if "?" in txt and 12 <= len(txt) <= 300 and not re.search(r"https?://", txt):
            qs.append(c)
    qs.sort(key=lambda c: c["likes"], reverse=True)
    for c in qs[:3]:
        txt = " ".join(c["text"].split())
        add("viewer_question", f"Answer a viewer: “{txt[:140]}”", "Short",
            min(90, 58 + 4 * c["likes"]),
            f"A viewer asked this under “{c['video_title']}”"
            + (f" and {c['likes']} people liked the comment." if c["likes"] else ".")
            + " Answering with a Short (and pinning a reply) shows people you listen.", c["video_id"], words(txt))

    # 5. Repackage the ones that stalled.
    stalled = [v for v in vids if v.get("age_days", 0) >= 5 and v["_lift"] < 0.6]
    stalled.sort(key=lambda v: v["_lift"])
    for v in stalled[:2]:
        add("repackage", f"New title and thumbnail for “{v['title']}”", "Update",
            30, f"It has {fnum(v['views'])} views after {int(v['age_days'])} days, about "
                f"{fnum(round(v['_rate'], 1))} a day vs a usual {fnum(round(base[v['is_short']], 1))}. "
                "A new title or thumbnail is a cheap test before making new videos.", v["id"])

    # 6. Rhythm.
    ypp = latest.get("ypp", {})
    if latest.get("last_upload"):
        gap = (now - parse_time(latest["last_upload"])).total_seconds() / 86400
        if ypp.get("uploads_90_days", 0) < 3:
            add("rhythm", "Upload a public video soon", "Any", 97,
                f"YPP needs 3 public uploads in the last 90 days and you have {ypp.get('uploads_90_days', 0)}.")
        elif gap >= 2:
            add("rhythm", f"Post a new Short: {int(gap)} days since your last upload", "Short",
                min(92, 55 + int(gap) * 6),
                f"Your last upload was {int(gap)} days ago. A steady rhythm helps YouTube keep showing the channel.")

    # 7. Funnel Shorts viewers into long videos.
    sh, lo = latest["formats"]["shorts"], latest["formats"]["long"]
    if sh["count"] and lo["count"] and sh["views"] > 2 * max(lo["views"], 1):
        add("funnel", "Link every Short to a long video (Related video)", "Setting on each Short", 72,
            f"Your Shorts have {fnum(sh['views'])} views and your long videos {fnum(lo['views'])}. "
            "Watch hours only come from long videos, so send Shorts viewers there. "
            "In Studio, open a Short, then Details > Related video.")
    elif sh["count"] and not lo["count"]:
        add("funnel", "Make your first long video", "Long video", 80,
            "You have Shorts but no long video, and watch hours (a YPP route) only come from long videos.")

    out.sort(key=lambda i: i["score"], reverse=True)
    seen, final = set(), []
    for i in out:
        if i["title"] in seen:
            continue
        seen.add(i["title"])
        final.append(i)

    early = total_views < 500 or hist_days < 7
    note = ("Early data: the channel has few views so far, so treat these ideas as hints, not proof. "
            "They get sharper as views and history grow.") if early else None
    for v in vids:
        v.pop("_rate", None)
        v.pop("_lift", None)
    return {"generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "note": note,
            "baseline": {"shorts_views_per_day": round(base[True], 2), "long_views_per_day": round(base[False], 2)},
            "ideas": final[:12]}


def subscriber_tips(latest, now):
    """Ways to turn viewers into subscribers, ordered by what the numbers say matters most.

    The public API shows total subscribers, not which video brought them (that is in
    Studio > Analytics > Audience), so these tips use channel-level numbers.
    """
    ch = latest["channel"]
    sh, lo = latest["formats"]["shorts"], latest["formats"]["long"]
    subs = ch.get("subscribers")
    views = ch.get("views") or 0
    tips = []

    def add(score, title, why, how):
        tips.append({"score": score, "title": title, "why": why, "how": how})

    rate = (subs / views * 1000) if (subs is not None and views) else None
    g = latest.get("gains", {})
    s7, v7 = (g.get("subscribers") or {}).get("7d"), (g.get("views") or {}).get("7d")
    rate_txt = f"Right now you get about {rate:.1f} subscribers per 1,000 views ({fnum(subs)} subs, {fnum(views)} views)." \
        if rate is not None else "Your subscriber count is hidden, so the rate can't be worked out."
    if s7 is not None and v7:
        rate_txt += f" In the last 7 days: {fnum(s7)} new subs from {fnum(v7)} views."

    shorts_share = sh["views"] / views if views else 0
    if sh["count"] and shorts_share > 0.6:
        add(90, "Send Shorts viewers to a long video",
            rate_txt + f" {shorts_share:.0%} of your views are on Shorts, and Shorts viewers swipe on fast, "
            "so most never see your channel. People who watch a long video are far more likely to subscribe.",
            ["In Studio, open each Short > Details > Related video, and pick the long video on the same story.",
             "End each Short's narration with one line like: “The full story is in the documentary, linked above.”"])
    top = max(latest.get("videos", []), key=lambda v: v["views"], default=None)
    if top and top["views"] > 0:
        add(85, f"Pin a comment on your most-watched video: “{top['title']}”",
            f"It has {fnum(top['views'])} views, the most on the channel, so it's where the most people could subscribe.",
            ["Post a comment that points to the next story (for example the playlist) and pin it.",
             "Keep it about the viewer: what they'll get if they subscribe, like a new Maharaj-ji story each week."])
    add(80, "Ask once, at the right moment, in the video itself",
        "A subscribe request works best right after you've given the viewer something, not in the first seconds.",
        ["In long videos: after the first story lands (about 1 to 2 minutes in), one calm line: "
         "“If these stories bring you peace, subscribe for the next one.”",
         "In Shorts: a 2-second end card is enough. Never open with it."])
    if lo["count"]:
        add(78, "Add an end screen with a Subscribe button to every long video",
            f"You have {lo['count']} long video{'s' if lo['count'] != 1 else ''}. "
            "End screens only work on long videos, and the last 20 seconds is when viewers decide what's next.",
            ["Studio > Content > the video > Editor > End screen.",
             "Add: Subscribe element, plus your playlist or the next Part."])
    add(75, "Make it a series people want to follow",
        "People subscribe to get the next one. A clear series with a rhythm gives them a reason.",
        ["Put a promise in the channel banner and description, like “New Maharaj-ji story every Sunday”, and keep it.",
         "Group videos in playlists (you have the documentary series one) and link the playlist in every description."])
    ups30 = sum(1 for v in latest.get("videos", []) if v.get("published")
                and (now - parse_time(v["published"])).days < 30)
    add(70, "Keep a steady upload rhythm",
        f"You've posted {ups30} public video{'s' if ups30 != 1 else ''} in the last 30 days. "
        "Steady uploads give new viewers more to binge, and binge-watchers subscribe.",
        ["Pick a rhythm you can keep: for example 1 long video a week and 1 Short a day.",
         "Schedule them ahead in Studio so the rhythm doesn't depend on a busy day."])
    add(65, "Set the channel home page for visitors who haven't subscribed",
        "Someone who taps your name from a Short lands on the home page. That's the moment to win them.",
        ["Studio > Customization > Layout: set a Channel trailer for people who haven't subscribed (Part 1 works).",
         "Put your best playlist near the top."])
    add(60, "Reply to comments in the first day",
        "Early replies make viewers feel heard and bring them back, and comments help a new video spread.",
        ["Studio > Comments: heart and reply to every comment for now. (Public replies are yours to post.)",
         "Turn good questions into Shorts, and say so in your reply."])
    tips.sort(key=lambda t: t["score"], reverse=True)
    return {"subs_per_1000_views": round(rate, 2) if rate is not None else None, "tips": tips}
