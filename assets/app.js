// Blanket of Grace dashboard: reads data/*.json (written by scripts/update.py) and draws the page.
// No keys or secrets live here: the page only reads the public numbers saved in data/.
{
  "use strict";
  const DATA = new URLSearchParams(location.search).get("data") || "data";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => (n == null ? "–" : Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 }));
  const short = (n) => {
    if (n == null) return "–";
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + "M";
    if (n >= 1e4) return Math.round(n / 1e3) + "K";
    return num(Math.round(n));
  };
  const day = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "–";
  const ago = (iso) => {
    if (!iso) return "–";
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 2) return "just now";
    if (m < 60) return m + " min ago";
    const h = Math.round(m / 60);
    if (h < 24) return h + " h ago";
    return Math.round(h / 24) + " days ago";
  };
  const safeImg = (u) => (/^https:\/\/[a-z0-9.-]+\.(ytimg|ggpht|googleusercontent)\.com\//i.test(u || "") ? u : "");
  const KIND = { double_down: "Build on a hit", topic: "Topic that works", packaging: "Title style",
    viewer_question: "Viewer question", repackage: "Refresh an old video", rhythm: "Upload rhythm", funnel: "Shorts to long" };
  const rate = (v) => (v.gain_7d_known && v.age_days > 7 ? v.gain_7d / 7 : v.views_per_day);

  async function get(name) {
    try {
      const r = await fetch(`${DATA}/${name}?v=${Date.now()}`);
      return r.ok ? await r.json() : null;
    } catch (e) { return null; }
  }
  function banner(html) { const b = $("#banner"); b.innerHTML = html; b.hidden = false; }

  // Decorative lotus-and-rays pattern for the hero, drawn once.
  function mandala() {
    const g = [];
    for (let i = 0; i < 16; i++) g.push(`<ellipse rx="10" ry="34" cy="-44" transform="rotate(${i * 22.5})"/>`);
    for (let i = 0; i < 8; i++) g.push(`<ellipse rx="7" ry="20" cy="-22" transform="rotate(${i * 45 + 22.5})"/>`);
    for (let i = 0; i < 48; i++) g.push(`<line y1="-82" y2="-94" transform="rotate(${i * 7.5})"/>`);
    $(".mandala").innerHTML = `<g fill="none" stroke="currentColor" stroke-width=".7">
      <circle r="96"/><circle r="80"/><circle r="12"/><circle r="4" fill="currentColor"/>${g.join("")}</g>`;
  }

  const charts = [];
  function lineChart(sel, pts, label) {
    const box = $(sel);
    const ok = pts.filter((p) => p.y != null && !isNaN(p.x));
    const draw = () => {
      if (ok.length < 2) {
        box.innerHTML = `<div class="empty">The line starts after the second update.${ok.length ? `<br>Now: ${num(ok[0].y)} ${esc(label)}.` : ""}</div>`;
        return;
      }
      const W = Math.max(box.clientWidth, 260), H = box.clientHeight || 210, L = 46, R = 12, T = 14, B = 26;
      const xs = ok.map((p) => p.x), ys = ok.map((p) => p.y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs);
      let y0 = Math.min(...ys), y1 = Math.max(...ys);
      if (y0 === y1) { y0 = Math.max(0, y0 - 1); y1 += 1; }
      const pad = (y1 - y0) * 0.08; y0 = Math.max(0, y0 - pad); y1 += pad;
      const X = (x) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
      const Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
      const d = ok.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
      const id = sel.slice(1) + "g";
      const ticks = [y0, (y0 + y1) / 2, y1].map((v) =>
        `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="currentColor" opacity=".08"/>
         <text class="ax" x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${short(v)}</text>`).join("");
      const last = ok[ok.length - 1];
      box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(label)} over time">
        <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--gold)" stop-opacity=".45"/><stop offset="1" stop-color="var(--gold)" stop-opacity="0"/></linearGradient></defs>
        ${ticks}
        <path d="${d}L${X(x1)},${H - B}L${X(x0)},${H - B}Z" fill="url(#${id})"/>
        <path d="${d}" fill="none" stroke="var(--gold)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${X(last.x)}" cy="${Y(last.y)}" r="5" fill="var(--gold2)" stroke="var(--panel)" stroke-width="2"/>
        <text class="ax" x="${L}" y="${H - 6}">${day(new Date(x0).toISOString())}</text>
        <text class="ax" x="${W - R}" y="${H - 6}" text-anchor="end">${day(new Date(x1).toISOString())}</text>
        <line class="hov" y1="${T}" y2="${H - B}" stroke="var(--gold2)" opacity="0"/>
      </svg><div class="ctip" hidden></div>`;
      const svg = box.querySelector("svg"), tip = box.querySelector(".ctip"), hov = box.querySelector(".hov");
      svg.addEventListener("pointermove", (e) => {
        const r = svg.getBoundingClientRect(), mx = e.clientX - r.left;
        let best = ok[0];
        for (const p of ok) if (Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
        hov.setAttribute("x1", X(best.x)); hov.setAttribute("x2", X(best.x)); hov.setAttribute("opacity", ".5");
        tip.hidden = false; tip.style.left = X(best.x) + "px"; tip.style.top = Y(best.y) + "px";
        tip.textContent = `${num(best.y)} ${label} · ${new Date(best.x).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
      });
      svg.addEventListener("pointerleave", () => { tip.hidden = true; hov.setAttribute("opacity", "0"); });
    };
    draw();
    const ro = new ResizeObserver(draw); ro.observe(box); charts.push(ro);
  }

  function ringSvg(pct, label) {
    const r = 26, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct || 0));
    const shown = p >= 100 ? "✓" : p >= 10 ? Math.round(p) + "%" : p > 0 && p < 1 ? "<1%" : Math.round(p) + "%";
    return `<svg viewBox="0 0 64 64" role="img" aria-label="${esc(label)}">
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="var(--line)" stroke-width="7"/>
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="${p >= 100 ? "var(--good)" : "var(--gold)"}" stroke-width="7" stroke-linecap="round"
        stroke-dasharray="${(c * Math.max(p, 1.5) / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 32 32)"/>
      <text x="32" y="37" text-anchor="middle">${shown}</text></svg>`;
  }
  function req(label, cur, goal, src) {
    if (!goal) return "";
    const known = cur != null, pct = known ? Math.min(100, (cur / goal) * 100) : 0, done = known && cur >= goal;
    const p = !known ? "" : done ? " ✓" : ` · ${pct > 0 && pct < 0.01 ? "under 0.01" : pct < 1 ? pct.toFixed(2) : Math.round(pct)}%`;
    return `<div class="req"><div class="row"><span>${esc(label)}</span><span>${known ? `<b>${num(cur)}</b> / ${num(goal)}${p}` : `– / ${num(goal)}`}</span></div>
      <div class="bar-t${done ? " done" : ""}"><i style="width:${pct}%"></i></div>${src ? `<div class="src">${src}</div>` : ""}</div>`;
  }
  function renderYpp(L) {
    const y = L.ypp, th = y.thresholds || {}, st = y.studio || {}, sv = y.shorts_views_90_days || {};
    const studioSrc = st.as_of ? `From YouTube Studio, ${esc(st.as_of)}` : "Only YouTube Studio has this. Add it to config.json to show it here.";
    const svCur = st.shorts_views_90_days != null ? st.shorts_views_90_days : sv.value;
    const svSrc = st.shorts_views_90_days != null ? studioSrc : sv.method === "history"
      ? "From public view counts over 90 days. Studio > Earn has YouTube's own count." : "At least this many, from Shorts posted in the last 90 days. Studio > Earn has YouTube's own count.";
    const ring = (label, cur, goal) => goal ? `<div class="ring">${ringSvg(cur == null ? 0 : (cur / goal) * 100, label)}
      <div><b>${num(cur)} <small class="muted">/ ${short(goal)}</small></b><span>${esc(label)}</span></div></div>` : "";
    const tier = (name, sub, t, rings) => `<div class="card tier"><h3>${name}</h3><div class="sub">${sub}</div>
      <div class="rings">${rings}</div>
      ${req("Watch hours, last 12 months", st.watch_hours_12_months, t.watch_hours_12_months, studioSrc)}
      <div class="or">or</div>
      ${req("Shorts views, last 90 days", svCur, t.shorts_views_90_days, svSrc)}</div>`;
    const e = th.early, f = th.full;
    $("#ypp-grid").innerHTML =
      (e ? tier("Early tier", "Memberships, Super Thanks and other fan funding", e,
        ring("Subscribers", y.subscribers, e.subscribers) + ring("Uploads in 90 days", y.uploads_90_days, e.uploads_90_days)) : "") +
      (f ? tier("Full tier", "Ad revenue on your videos", f,
        ring("Subscribers", y.subscribers, f.subscribers) + ring("Shorts views in 90 days", svCur, f.shorts_views_90_days)) : "");
    $("#ypp-note").textContent = "Each tier needs the subscribers, plus either the watch hours or the Shorts views. Thresholds from YouTube Help.";
  }

  // YouTube API quota: our own count of the units each update spends (the API never reports what's left).
  function renderQuota(Q, live) {
    const box = $("#quota-grid");
    const sec = $("#quota");
    if (!Q || !Q.days) {
      box.innerHTML = `<div class="card"><p class="muted">The count starts with the next automatic update.</p></div>`;
      $("#quota-note").textContent = "";
      sec.hidden = false;
      return;
    }
    const limit = Q.limit || 10000;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
    const d = Q.days[today] || { workflow_units: 0, runs: 0, failed_runs: 0 };
    const liveUnits = live && live.day === today && live.units_today != null ? live.units_today : 0;
    const used = d.workflow_units + liveUnits;
    const pct = Math.min(100, (used / limit) * 100);
    const perRun = d.runs ? Math.round(d.workflow_units / d.runs) : Q.last_run_units;
    const days = Object.keys(Q.days).sort().slice(-7);
    const peak = Math.max(1, ...days.map((k) => Q.days[k].workflow_units));
    box.innerHTML = `<div class="card tier"><h3>Used today</h3>
        <div class="sub">Resets at midnight Pacific time (3 AM Toronto)</div>
        <div class="rings"><div class="ring">${ringSvg(pct, "Units used today")}
          <div><b>${num(used)} <small class="muted">/ ${num(limit)}</small></b><span>${num(limit - used)} units left</span></div></div></div>
        <div class="req"><div class="row"><span>Automatic updates</span><span><b>${num(d.workflow_units)}</b> units · ${num(d.runs)} run${d.runs === 1 ? "" : "s"}</span></div></div>
        <div class="req"><div class="row"><span>Refresh button</span><span>${live && live.cap ? `<b>${num(liveUnits)}</b> of its own ${num(live.cap)} cap` : "not set up yet"}</span></div></div>
        <div class="src">About ${num(perRun)} units per update. At one update every 6 minutes, that's about 240 updates a day.</div></div>
      <div class="card tier"><h3>Last 7 days</h3><div class="sub">Units spent by the automatic updates</div>
        ${days.map((k) => `<div class="req"><div class="row"><span>${esc(new Date(k + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</span>
          <span><b>${num(Q.days[k].workflow_units)}</b>${Q.days[k].failed_runs ? ` · ${Q.days[k].failed_runs} failed` : ""}</span></div>
          <div class="bar-t"><i style="width:${(Q.days[k].workflow_units / peak) * 100}%"></i></div></div>`).join("")}</div>`;
    $("#quota-note").textContent = "This is our own count of what the site spends. YouTube doesn't show what's left, so Google Cloud > APIs > YouTube Data API > Quotas has the official number.";
    sec.hidden = false;
  }

  function ideaChips(i, v) {
    return `<div class="chips"><span class="chip">${esc(i.format)}</span><span class="chip">${esc(KIND[i.kind] || i.kind)}</span>
      ${i.already_planned ? `<span class="chip plan">Already in your plan</span>` : ""}
      ${v ? `<a class="chip" href="https://youtu.be/${encodeURIComponent(v.id)}" target="_blank" rel="noopener">Watch the video</a>` : ""}</div>`;
  }
  function renderIdeas(I, L) {
    $("#ideas-note").textContent = I.note || "Ranked by how strongly your own numbers back each one.";
    const byId = Object.fromEntries((L.videos || []).map((v) => [v.id, v]));
    const all = (I.ideas || []).slice(0, 8);
    if (!all.length) { $("#idea-list").innerHTML = `<p class="muted">Ideas appear once videos have views.</p>`; return; }
    const [top, ...rest] = all;
    const r = 44, c = 2 * Math.PI * r;
    $("#idea-top").innerHTML = `<div class="featured">
      <svg class="score-ring" viewBox="0 0 104 104" role="img" aria-label="Score ${top.score} of 100">
        <circle cx="52" cy="52" r="${r}" fill="none" stroke="var(--line)" stroke-width="8"/>
        <circle cx="52" cy="52" r="${r}" fill="none" stroke="var(--gold)" stroke-width="8" stroke-linecap="round"
          stroke-dasharray="${(c * top.score / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 52 52)"/>
        <text x="52" y="60" text-anchor="middle" font-size="28">${top.score}</text></svg>
      <div><div class="tag-top">Top pick for your next video</div><h4>${esc(top.title)}</h4>${ideaChips(top, top.based_on && byId[top.based_on])}
      <p>${esc(top.why)}</p></div></div>`;
    $("#idea-list").innerHTML = rest.map((i) => `<div class="card idea"><div class="score" title="Score out of 100">${i.score}</div><div>
      <h4>${esc(i.title)}</h4>${ideaChips(i, i.based_on && byId[i.based_on])}<p>${esc(i.why)}</p></div></div>`).join("");
  }

  function renderSubs(I) {
    const S = I && I.subscribers;
    if (!S) return;
    $("#subs-note").textContent = S.subs_per_1000_views != null
      ? `About ${num(S.subs_per_1000_views)} subscribers per 1,000 views right now.` : "";
    $("#sub-tips").innerHTML = S.tips.slice(0, 6).map((t) => `<div class="card tipc"><h4>${esc(t.title)}</h4><p>${esc(t.why)}</p>
      <ul>${t.how.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>`).join("");
  }

  function thumb(v) {
    const u = safeImg(v.thumb);
    return u ? `<img src="${esc(u)}" alt="" loading="lazy">` : `<span class="noimg"></span>`;
  }
  function renderWorking(L) {
    const vs = (L.videos || []).filter((v) => v.views > 0).sort((a, b) => rate(b) - rate(a)).slice(0, 5);
    const max = Math.max(1, ...vs.map(rate));
    $("#top5").innerHTML = vs.map((v) => `<li>${thumb(v)}<div>
      <a class="t" href="https://youtu.be/${encodeURIComponent(v.id)}" target="_blank" rel="noopener">${esc(v.title)}</a>
      <span class="n">${v.is_short ? "Short" : "Long video"} · ${num(rate(v))} views a day · ${num(v.views)} total</span>
      <div class="meter"><i style="width:${(rate(v) / max) * 100}%"></i></div></div></li>`).join("") || `<li class="muted">No views yet.</li>`;
    const f = L.formats, tot = Math.max(1, f.shorts.views + f.long.views), sp = (f.shorts.views / tot) * 100;
    const block = (name, s) => `<div class="fmt"><div class="name">${name}</div><div class="nums">
      <div><b>${num(s.count)}</b><span>videos</span></div><div><b>${short(s.views)}</b><span>views</span></div>
      <div><b>${num(s.avg_views)}</b><span>avg per video</span></div></div></div>`;
    $("#formats").innerHTML = `<div><div class="share"><i style="width:${sp}%;background:var(--gold)"></i><i style="width:${100 - sp}%;background:var(--rose)"></i></div>
      <div class="share-l"><span>Shorts ${Math.round(sp)}% of views</span><span>Long ${Math.round(100 - sp)}%</span></div></div>
      ${block("Shorts", f.shorts)}${block("Long videos", f.long)}`;
  }

  let sortKey = "views", sortDir = -1, filt = "all", q = "";
  function renderTable(L) {
    let vs = (L.videos || []).slice();
    if (filt !== "all") vs = vs.filter((v) => (filt === "short") === v.is_short);
    if (q) vs = vs.filter((v) => v.title.toLowerCase().includes(q));
    vs.sort((a, b) => {
      const x = a[sortKey], y = b[sortKey];
      if (typeof x === "string") return sortDir * x.localeCompare(y);
      return sortDir * ((x == null ? -1 : x) - (y == null ? -1 : y));
    });
    document.querySelectorAll("#vtable th").forEach((th) => th.classList.toggle("sorted", th.dataset.k === sortKey));
    $("#vtable tbody").innerHTML = vs.map((v) => `<tr>
      <td><div class="vid">${thumb(v)}<span><a href="https://youtu.be/${encodeURIComponent(v.id)}" target="_blank" rel="noopener">${esc(v.title)}</a>${v.is_short ? '<span class="tag">Short</span>' : ""}</span></div></td>
      <td class="num">${day(v.published)}</td><td class="num">${num(v.views)}</td>
      <td class="num">${v.gain_7d == null ? "–" : "+" + num(v.gain_7d)}</td><td class="num">${num(v.views_per_day)}</td>
      <td class="num">${num(v.likes)}</td><td class="num">${num(v.comments)}</td></tr>`).join("")
      || `<tr><td colspan="7" class="muted">No videos match.</td></tr>`;
  }

  // Refresh data: with a live helper set up (config.json "live_url", see worker/README.md), one press
  // fetches live numbers from YouTube through that helper, which holds the key. Without it, the button
  // loads the newest numbers GitHub saved and points to the update page. This page never holds a key or token.
  const WORKFLOW = "https://github.com/vatsal-patel-sales/blanket-of-grace-dashboard/actions/workflows/update.yml";
  let CUR = null, polling = null, SAVED = {}, LIVE = null, CFG = null;

  async function config() {
    if (CFG) return CFG;
    try { const r = await fetch(`config.json?v=${Date.now()}`); CFG = r.ok ? await r.json() : {}; } catch (e) { CFG = {}; }
    return CFG;
  }
  const liveUrl = (c) => (/^https:\/\/[a-z0-9.-]+\.workers\.dev(\/[\w\/-]*)?$/i.test((c && c.live_url) || "") ? c.live_url : "");

  // Put live counts on top of the saved data, so the page shows them everywhere.
  function withLive(L, H, live) {
    if (!L || !live || !live.channel) return [L, H];
    const L2 = JSON.parse(JSON.stringify(L));
    const by = new Map((live.videos || []).map((v) => [v.id, v]));
    for (const v of L2.videos || []) {
      const n = by.get(v.id);
      if (!n) continue;
      if (v.age_days > 0 && n.views >= v.views) v.views_per_day = n.views / v.age_days;
      v.views = n.views; if (n.likes != null) v.likes = n.likes; if (n.comments != null) v.comments = n.comments;
    }
    const vs = (L2.videos || []).reduce((t, v) => t + (v.views || 0), 0);
    if (live.channel.subscribers != null) L2.channel.subscribers = live.channel.subscribers;
    L2.channel.views = Math.max(live.channel.views || 0, vs);
    L2.ypp.subscribers = L2.channel.subscribers;
    L2.generated_at = live.at;
    const H2 = H ? { ...H, channel: [...(H.channel || []), { t: live.at, subs: L2.channel.subscribers, views: L2.channel.views }] } : H;
    return [L2, H2];
  }

  // Watch next, subscriber goal and Coming soon (settings in config.json).
  const vid = (id) => (/^[\w-]{11}$/.test(id || "") ? id : "");
  // Put a player in place only when the video changes, so a reload of the numbers never stops playback.
  const setPlayer = (sel, id, title) => { const el = $(sel); if (el.dataset.id === id) return; el.dataset.id = id || ""; el.innerHTML = embed(id, title); };
  const embed = (id, title) => vid(id) ? `<iframe src="https://www.youtube-nocookie.com/embed/${vid(id)}?rel=0" title="${esc(title)}" loading="lazy"
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>` : "";
  const words = (t) => new Set(String(t || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2));
  const alike = (a, b) => { const A = words(a), B = words(b); let n = 0; A.forEach((w) => B.has(w) && n++); return n / Math.max(1, new Set([...A, ...B]).size); };

  function renderWatch(L, C) {
    const vs = L.videos || [];
    const shorts = vs.filter((v) => v.is_short && v.views > 0).sort((a, b) => rate(b) - rate(a));
    const s = shorts[0];
    const longId = vid(C.featured_long_id) || ((vs.filter((v) => !v.is_short).sort((a, b) => b.views - a.views)[0]) || {}).id;
    const lv = vs.find((v) => v.id === longId);
    if (!s && !longId) return;
    $("#watch").hidden = false;
    if (s) {
      setPlayer("#w-short", s.id, s.title);
      $("#w-short-cap").innerHTML = `<b>${esc(s.title)}</b><span>Strongest Short right now · about ${num(Math.round(rate(s)))} views a day</span>`;
    } else $(".short-player").hidden = true;
    setPlayer("#w-long", longId, lv ? lv.title : "Full documentary");
    $("#w-long-cap").innerHTML = `<b>${esc(lv ? lv.title : "Full documentary")}</b><span>The full documentary, in two parts</span>`;
  }

  function renderGoal(L, C) {
    const c = L.channel, subs = c.subscribers;
    const goals = (C.subscriber_goals || [100, 500, 1000]).filter((g) => g > 0).sort((a, b) => a - b);
    const next = goals.find((g) => subs == null || g > subs) || goals[goals.length - 1];
    const pct = subs == null ? 0 : Math.min(100, (subs / next) * 100);
    const subUrl = `https://www.youtube.com/${/^@[\w.-]+$/.test(c.handle || "") ? c.handle : "@BlanketofGrace"}?sub_confirmation=1`;
    $("#goal").innerHTML = `<h3>Help us reach ${num(next)} subscribers</h3>
      <div class="big">${subs == null ? "–" : num(subs)} <small>of ${num(next)}</small></div>
      <div class="bar-t"><i style="width:${pct}%"></i></div>
      <div class="steps">${goals.map((g) => `<span class="${subs != null && subs >= g ? "hit" : ""}">${num(g)}${subs != null && subs >= g ? " ✓" : ""}</span>`).join("")}</div>
      <a class="sub-btn" href="${subUrl}" target="_blank" rel="noopener">
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10 15.5v-7l6 3.5-6 3.5zM21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2 26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8z"/></svg>
        Subscribe on YouTube</a>
      <p>${num(Math.max(0, next - (subs || 0)))} more to the next goal. ${next >= 500 ? "500 opens YouTube's early monetization tier." : ""}</p>`;
  }

  function renderSoon(L, C) {
    const up = (L.videos || []).map((v) => v.title);
    const soon = (C.coming_soon || []).filter((t) => !up.some((u) => alike(t, u) >= 0.6)).slice(0, 12);
    if (!soon.length && !C.weekly_promise) return;
    $("#soon").hidden = false;
    $("#promise").innerHTML = C.weekly_promise ? `<span class="day">Every Saturday</span><p>${esc(C.weekly_promise.replace(/^Every Saturday:\s*/i, ""))}</p>` : "";
    $("#promise").hidden = !C.weekly_promise;
    $("#soon-list").innerHTML = soon.map((t, i) => `<div class="soon-card"><span class="chip">${i === 0 && /famous|documentary/i.test(t) ? "New film" : "Short"}</span><b>${esc(t)}</b></div>`).join("");
    $("#soon-note").textContent = soon.length ? `${soon.length} videos in the works. Subscribe to see them first.` : "";
  }

  // Where viewers watch from (YouTube Analytics, saved in data/audience.json by the update).
  const flag = (cc) => /^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "🌐";
  const cname = (() => { let dn = null; try { dn = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) {}
    return (cc) => { try { return (dn && dn.of(cc)) || cc; } catch (e) { return cc; } }; })();
  // Suggestions for reaching each community. They are ideas to test, not facts about the viewers.
  const COMMUNITY = {
    IN: "India: try Hindi titles or Hindi captions on your best Shorts, and post when it's evening in India (about 8 AM Toronto).",
    NP: "Nepal: Hindi captions reach many viewers there too.",
    US: "United States: English titles work; evening posts (6 to 9 PM Eastern) catch both the US and Canada.",
    CA: "Canada: Toronto evenings are a good time to post, and Indian-Canadian communities follow Maharaj-ji closely.",
    GB: "United Kingdom: posting around 2 PM Toronto lands in UK evening.",
    AU: "Australia: posting around 5 AM Toronto lands in Australian evening.",
  };
  let WHERE = "countries_90_days";
  function renderWhere(A) {
    const grid = $("#where-grid");
    if (A && A.sign_in_failed && !(A.countries_90_days || A.countries_lifetime)) {
      grid.innerHTML = `<div class="card"><h3>The Google sign-in didn't work yet</h3>
        <p class="muted">Google turned down the saved sign-in (${esc(ago(A.at))}). The client ID, client secret and refresh token in GitHub's secrets must all come from the same OAuth client. Fix them, then run the update again.</p></div>`;
      $("#where-period").hidden = true; $("#where-note").textContent = "";
      return;
    }
    if (!A || !(A.countries_90_days || A.countries_lifetime)) {
      grid.innerHTML = `<div class="card"><h3>Turns on after a one-time Google sign-in</h3>
        <p class="muted">Viewer countries come from YouTube Analytics, which needs your read-only Google sign-in saved in GitHub's locked settings. The steps are in SETUP.md under "Viewer countries".</p></div>`;
      $("#where-period").hidden = true; $("#where-note").textContent = "";
      return;
    }
    $("#where-period").hidden = false;
    const list = (A[WHERE] || []).filter((c) => c.views > 0);
    const total = list.reduce((t, c) => t + c.views, 0);
    const top = list.slice(0, 10), max = Math.max(1, ...top.map((c) => c.views));
    const top3 = list.slice(0, 3), share3 = total ? Math.round(top3.reduce((t, c) => t + c.views, 0) / total * 100) : 0;
    const tips = top3.map((c) => COMMUNITY[c.code]).filter(Boolean);
    grid.innerHTML = `<div class="card">${top.length ? `<ul class="clist">${top.map((c) => `<li>
        <span class="flag" aria-hidden="true">${flag(c.code)}</span><span class="name">${esc(cname(c.code))}</span>
        <span class="num">${num(c.views)} views · ${total ? Math.round(c.views / total * 100) : 0}%</span>
        <div class="bar-t"><i style="width:${(c.views / max) * 100}%"></i></div></li>`).join("")}</ul>`
        : `<p class="muted">YouTube hasn't reported countries for this period yet. It leaves out countries with very few views.</p>`}</div>
      <div class="card focus"><h3>Who to focus on</h3>
        ${top3.length ? `<div class="big">${share3}%</div><p class="muted">of views come from ${esc(top3.map((c) => cname(c.code)).join(", "))}.</p>` : ""}
        <ul>${(tips.length ? tips : ["Keep titles simple English, and add Hindi captions to the Shorts that do best."]).map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`;
    $("#where-note").textContent = `From YouTube Analytics, ${ago(A.at)}. YouTube groups countries with very few views, so small ones may be missing.`;
  }

  function render(status, L, I, H, Q, A) {
    const b = $("#banner"); b.hidden = true; b.innerHTML = "";
    if (status && !status.ok) banner(status.at ? `<b>The last update didn't work</b> (${esc(ago(status.at))}): ${esc(status.message)}` : esc(status.message));
    if (status && status.sample) banner(`<b>Sample data.</b> ${esc(status.message)}`);
    renderQuota(Q, LIVE);
    renderWhere(A);
    if (!L) {
      $("#updated").textContent = "No data yet";
      $("#headline").textContent = "Waiting for the first update";
      if (!status) banner("No data yet. Follow SETUP.md, then run the <b>Update channel stats</b> workflow once.");
      return;
    }
    [L, H] = withLive(L, H, LIVE);
    CUR = L;
    const C = CFG || {};
    renderWatch(L, C); renderGoal(L, C); renderSoon(L, C);
    const c = L.channel, g = L.gains, f = L.formats;
    document.title = `${c.title} · Channel Dashboard`;
    $("#brand").textContent = c.title;
    $("#updated").textContent = (LIVE && LIVE.at === L.generated_at ? "Live, " : "Updated ") + ago(L.generated_at);
    $("#updated").title = new Date(L.generated_at).toLocaleString();
    const av = $("#avatar"), au = safeImg(c.avatar);
    if (au) av.style.backgroundImage = `url("${au}")`; else av.textContent = (c.title || "?").slice(0, 1);

    const best = (L.videos || []).filter((v) => v.views > 0).sort((a, b) => rate(b) - rate(a))[0];
    $("#kicker").innerHTML = `<a href="https://www.youtube.com/${encodeURIComponent(c.handle || "")}" target="_blank" rel="noopener">${esc(c.handle || c.title)}</a> · Channel dashboard`;
    $("#headline").textContent = best ? `“${best.title}” is your strongest video right now` : `${c.title} is just getting started`;
    $("#lede").textContent = best
      ? `It's getting about ${num(rate(best))} views a day. Across ${num(f.shorts.count + f.long.count)} videos the channel has ${num(c.views)} views and ${num(c.subscribers)} subscribers.`
      : `Across ${num(f.shorts.count + f.long.count)} videos the channel has ${num(c.views)} views and ${num(c.subscribers)} subscribers.`;

    const dl = (d, label) => d == null ? `${label}: not enough history yet` : `<span class="${d > 0 ? "up" : d < 0 ? "down" : ""}">${d > 0 ? "+" : ""}${num(d)}</span> ${label}`;
    const lastUp = L.last_upload ? Math.floor((Date.now() - new Date(L.last_upload)) / 864e5) : null;
    $("#stats").innerHTML = [
      ["Subscribers", c.subscribers == null ? "Hidden" : num(c.subscribers), `${dl(g.subscribers["24h"], "in 24 h")}<br>${dl(g.subscribers["7d"], "in 7 days")}`],
      ["Total views", num(c.views), `${dl(g.views["24h"], "in 24 h")}<br>${dl(g.views["7d"], "in 7 days")}`],
      ["Public videos", num(f.shorts.count + f.long.count), `${f.shorts.count} Shorts · ${f.long.count} long`],
      ["Last upload", lastUp == null ? "–" : lastUp === 0 ? "Today" : `${lastUp} day${lastUp === 1 ? "" : "s"} ago`, `${L.ypp.uploads_90_days} uploads in the last 90 days`],
    ].map(([l, v, d]) => `<div class="stat"><div class="label">${l}</div><div class="value">${v}</div><div class="delta">${d}</div></div>`).join("");

    charts.splice(0).forEach((ro) => ro.disconnect());
    const pts = (H && H.channel) || [];
    $("#subs-now").textContent = num(c.subscribers) + " now";
    $("#views-now").textContent = num(c.views) + " now";
    lineChart("#chart-subs", pts.map((p) => ({ x: Date.parse(p.t), y: p.subs })), "subscribers");
    lineChart("#chart-views", pts.map((p) => ({ x: Date.parse(p.t), y: p.views })), "views");
    renderYpp(L);
    if (I) { renderIdeas(I, L); renderSubs(I); }
    renderWorking(L);
    $("#vcount").textContent = `${num(L.videos.length)} videos · click a column to sort`;
    renderTable(L);

    const qs = (L.comments || []).filter((x) => (x.text || "").trim().length > 3).sort((a, b) => b.likes - a.likes).slice(0, 6);
    $("#questions").hidden = !qs.length;
    $("#qlist").innerHTML = qs.map((x) => `<div class="card quote">“${esc(x.text.trim())}”
      <small>on ${esc(x.video_title)}${x.likes ? ` · ${x.likes} like${x.likes === 1 ? "" : "s"}` : ""}</small></div>`).join("");
  }

  async function load() {
    await config();
    const [status, L, I, H, Q, A] = await Promise.all([get("status.json"), get("latest.json"), get("ideas.json"), get("history.json"), get("quota.json"), get("audience.json")]);
    // Drop live numbers once a saved update is newer than them.
    if (LIVE && L && Date.parse(L.generated_at) >= Date.parse(LIVE.at)) LIVE = null;
    SAVED = { status, L, I, H, Q, A };
    render(status, L, I, H, Q, A);
    return L ? L.generated_at : null;
  }

  function refreshMsg(html) { const m = $("#refresh-msg"); m.innerHTML = html; m.hidden = !html; }

  // Refresh: load the newest saved numbers now. If they're the same as before, offer a
  // one-click way to make GitHub fetch brand-new numbers, then keep checking until they land.
  async function refresh() {
    const btn = $("#refresh"); btn.disabled = true; btn.classList.add("spin");
    const url = liveUrl(await config());
    if (url) {
      try {
        const r = await fetch(url, { cache: "no-store" });
        const j = await r.json();
        if (j && j.channel && j.at) {
          LIVE = j;
          await load();
          btn.disabled = false; btn.classList.remove("spin");
          refreshMsg(j.capped ? `Today's live limit is reached, so these are the last live numbers, from ${esc(ago(j.at))}. Automatic updates carry on.`
            : `Live from YouTube, ${esc(ago(j.at))}.`);
          setTimeout(() => refreshMsg(""), 6000);
          return;
        }
      } catch (e) { /* fall through to the saved numbers */ }
    }
    const before = CUR && CUR.generated_at;
    const now = await load();
    btn.disabled = false; btn.classList.remove("spin");
    if (now && now !== before) { refreshMsg(`New numbers loaded, from ${esc(ago(now))}.`); setTimeout(() => refreshMsg(""), 6000); return; }
    refreshMsg(`These are the newest saved numbers, from ${esc(ago(now))}. To fetch brand-new ones from YouTube,
      <a href="${WORKFLOW}" target="_blank" rel="noopener">open the update on GitHub</a> and press <b>Run workflow</b>.
      This page will load them by itself about 2 minutes later.`);
    startPolling(now);
  }
  function startPolling(since) {
    clearInterval(polling);
    let tries = 0;
    polling = setInterval(async () => {
      tries += 1;
      const now = await load();
      if (now && now !== since) { clearInterval(polling); refreshMsg(`New numbers loaded, from ${esc(ago(now))}.`); setTimeout(() => refreshMsg(""), 8000); }
      else if (tries >= 20) { clearInterval(polling); }
    }, 30000);
  }

  function setup() {
    mandala();
    document.querySelectorAll("#vtable th").forEach((th) => {
      th.tabIndex = 0;
      const go = () => { if (!CUR) return; const k = th.dataset.k; sortDir = sortKey === k ? -sortDir : (k === "title" ? 1 : -1); sortKey = k; renderTable(CUR); };
      th.addEventListener("click", go);
      th.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
    document.querySelectorAll("#vfilters button").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll("#vfilters button").forEach((x) => x.classList.toggle("on", x === b));
      filt = b.dataset.f; if (CUR) renderTable(CUR);
    }));
    $("#search").addEventListener("input", (e) => { q = e.target.value.trim().toLowerCase(); if (CUR) renderTable(CUR); });
    $("#refresh").addEventListener("click", refresh);
    document.querySelectorAll("#where-period button").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll("#where-period button").forEach((x) => x.classList.toggle("on", x === b));
      WHERE = b.dataset.p; renderWhere(SAVED.A);
    }));
    // Quietly pick up the 6-minute updates while the page stays open.
    setInterval(() => { if (!document.hidden) load(); }, 3 * 60 * 1000);
  }
  setup();
  load();
}
