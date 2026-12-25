// Channel dashboard: reads data/*.json (written by scripts/update.py) and draws the page.
(function () {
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
    return num(n);
  };
  const delta = (d, label) => d == null ? `<span>${label}: not enough history yet</span>`
    : `<span class="${d > 0 ? "up" : d < 0 ? "down" : ""}">${d > 0 ? "+" : ""}${num(d)}</span> ${label}`;
  const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "–";
  const day = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "–";

  async function get(name) {
    try {
      const r = await fetch(`${DATA}/${name}?v=${Date.now()}`);
      return r.ok ? await r.json() : null;
    } catch (e) { return null; }
  }

  function banner(html) { const b = $("#banner"); b.innerHTML = html; b.hidden = false; }

  function lineChart(el, pts, label) {
    const box = $(el);
    const ok = pts.filter((p) => p.y != null);
    if (ok.length < 2) {
      box.innerHTML = `<div class="empty">The line starts after the second update.${ok.length ? ` Now: ${num(ok[0].y)} ${label}.` : ""}</div>`;
      return;
    }
    const W = 600, H = 170, L = 44, R = 10, T = 10, B = 24;
    const xs = ok.map((p) => p.x), ys = ok.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (y0 === y1) { y0 -= 1; y1 += 1; }
    const X = (x) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
    const Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
    const d = ok.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
    const area = d + `L${X(x1)},${H - B}L${X(x0)},${H - B}Z`;
    const ticks = [y0, (y0 + y1) / 2, y1].map((v) =>
      `<text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="currentColor" opacity=".6">${short(Math.round(v))}</text>
       <line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="currentColor" opacity=".1"/>`).join("");
    const last = ok[ok.length - 1];
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label)} over time">
      ${ticks}
      <path d="${area}" fill="var(--accent)" opacity=".12"/>
      <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.2" vector-effect="non-scaling-stroke"/>
      <circle cx="${X(last.x)}" cy="${Y(last.y)}" r="3.5" fill="var(--accent)"/>
      <text x="${L}" y="${H - 6}" font-size="11" fill="currentColor" opacity=".6">${day(new Date(x0).toISOString())}</text>
      <text x="${W - R}" y="${H - 6}" text-anchor="end" font-size="11" fill="currentColor" opacity=".6">${day(new Date(x1).toISOString())}</text>
    </svg>`;
  }

  function req(label, cur, goal, src) {
    if (!goal) return "";
    const known = cur != null;
    const pct = known ? Math.min(100, (cur / goal) * 100) : 0;
    const done = known && cur >= goal;
    return `<div class="req"><div class="row"><span>${esc(label)}</span>
      <span>${known ? `<b>${num(cur)}</b> / ${num(goal)}${done ? " ✓" : ` · ${pct > 0 && pct < 0.01 ? "under 0.01" : pct < 1 ? pct.toFixed(2) : Math.round(pct)}%`}` : `? / ${num(goal)}`}</span></div>
      <div class="bar${done ? " done" : ""}"><i style="width:${pct}%"></i></div>
      ${src ? `<div class="src">${src}</div>` : ""}</div>`;
  }

  function renderYpp(L) {
    const y = L.ypp, th = y.thresholds || {}, st = y.studio || {};
    const sv = y.shorts_views_90_days || {};
    const studioSrc = st.as_of ? `From YouTube Studio, ${esc(st.as_of)} (typed into config.json)` :
      "Only YouTube Studio has this. Type it into config.json (studio_numbers) to show it here.";
    const svCur = st.shorts_views_90_days != null ? st.shorts_views_90_days : sv.value;
    const svSrc = st.shorts_views_90_days != null ? studioSrc :
      sv.method === "history" ? "Public view counts over the last 90 days. YouTube's own count (Studio > Earn) can be lower."
        : "At least this many: views on Shorts posted in the last 90 days. Studio > Earn has the official number.";
    const tier = (name, t, extra) => `<div class="card"><h3>${name}</h3>
      ${req("Subscribers", y.subscribers, t.subscribers, "")}
      ${extra}
      ${req("Watch hours, last 12 months", st.watch_hours_12_months, t.watch_hours_12_months, studioSrc)}
      <div class="or">or</div>
      ${req("Shorts views, last 90 days", svCur, t.shorts_views_90_days, svSrc)}</div>`;
    $("#ypp-grid").innerHTML =
      (th.early ? tier("Early tier (fan funding: memberships, Super Thanks)", th.early,
        req("Public uploads, last 90 days", y.uploads_90_days, th.early.uploads_90_days, "")) : "") +
      (th.full ? tier("Full tier (ad revenue)", th.full, "") : "");
    $("#ypp-note").innerHTML = `You need the subscribers and uploads, plus <b>either</b> the watch hours <b>or</b> the Shorts views. ` +
      `Thresholds from YouTube Help (support.google.com/youtube/answer/13429240); check there if YouTube changes them.`;
  }

  const KIND = { double_down: "Build on a hit", topic: "Topic that works", packaging: "Title style",
    viewer_question: "Viewer question", repackage: "Refresh an old video", rhythm: "Upload rhythm", funnel: "Shorts to long" };
  function renderIdeas(I, L) {
    $("#ideas-note").textContent = I.note || "Ranked by how strongly your own numbers back each one.";
    const byId = Object.fromEntries((L.videos || []).map((v) => [v.id, v]));
    $("#idea-list").innerHTML = (I.ideas || []).slice(0, 8).map((i) => {
      const v = i.based_on && byId[i.based_on];
      return `<div class="idea"><div class="score" title="Score out of 100">${i.score}</div><div>
        <h4>${esc(i.title)}</h4>
        <div class="chips"><span class="chip">${esc(i.format)}</span><span class="chip">${esc(KIND[i.kind] || i.kind)}</span>
        ${i.already_planned ? `<span class="chip plan">In your plan: ${esc(i.already_planned)}</span>` : ""}
        ${v ? `<a class="chip" href="https://youtu.be/${esc(v.id)}" target="_blank" rel="noopener">watch the video</a>` : ""}</div>
        <p>${esc(i.why)}</p></div></div>`;
    }).join("") || `<p class="muted">No ideas yet. They appear once videos have views.</p>`;
  }

  function renderSubs(I) {
    const S = I.subscribers;
    if (!S) return;
    $("#subs-note").textContent = S.subs_per_1000_views != null
      ? `You get about ${num(S.subs_per_1000_views)} subscribers per 1,000 views. Which video brought each subscriber is in Studio > Analytics > Audience.`
      : "";
    $("#sub-tips").innerHTML = S.tips.slice(0, 6).map((t) => `<div class="card tip"><h4>${esc(t.title)}</h4><p>${esc(t.why)}</p>
      <ul>${t.how.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>`).join("");
  }

  function renderWorking(L) {
    const vs = (L.videos || []).filter((v) => v.views > 0);
    const rate = (v) => v.gain_7d_known && v.age_days > 7 ? v.gain_7d / 7 : v.views_per_day;
    $("#top5").innerHTML = vs.sort((a, b) => rate(b) - rate(a)).slice(0, 5).map((v) =>
      `<li><a href="https://youtu.be/${esc(v.id)}" target="_blank" rel="noopener">${esc(v.title)}</a>
       ${v.is_short ? '<span class="tag">Short</span>' : ""}<br><span class="n">${num(rate(v))} views a day · ${num(v.views)} total</span></li>`).join("")
      || '<li class="muted">No views yet.</li>';
    const f = L.formats;
    const row = (name, s) => `<tr><td>${name}</td><td>${s.count}</td><td>${num(s.views)}</td><td>${num(s.avg_views)}</td>
      <td>${num(s.median_views_per_day)}</td><td>${s.like_rate == null ? "–" : (s.like_rate * 100).toFixed(1) + "%"}</td></tr>`;
    $("#formats").innerHTML = `<table class="ftable"><tr><th></th><th>Videos</th><th>Views</th><th>Avg</th><th>Usual/day</th><th>Likes per view</th></tr>
      ${row("Shorts", f.shorts)}${row("Long videos", f.long)}</table>`;
  }

  let sortKey = "published", sortDir = -1, filt = "all";
  function renderTable(L) {
    let vs = (L.videos || []).slice();
    if (filt !== "all") vs = vs.filter((v) => (filt === "short") === v.is_short);
    vs.sort((a, b) => {
      const x = a[sortKey], y = b[sortKey];
      if (typeof x === "string") return sortDir * x.localeCompare(y);
      return sortDir * ((x == null ? -1 : x) - (y == null ? -1 : y));
    });
    $("#vtable tbody").innerHTML = vs.map((v) => `<tr>
      <td><div class="vid">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : "<img alt=''>"}
        <a href="https://youtu.be/${esc(v.id)}" target="_blank" rel="noopener">${esc(v.title)}</a>${v.is_short ? '<span class="tag">Short</span>' : ""}</div></td>
      <td class="num">${day(v.published)}</td><td class="num">${num(v.views)}</td>
      <td class="num">${v.gain_7d == null ? "–" : "+" + num(v.gain_7d)}</td><td class="num">${num(v.views_per_day)}</td>
      <td class="num">${num(v.likes)}</td><td class="num">${num(v.comments)}</td></tr>`).join("");
  }

  async function main() {
    const [status, L, I, H, cfg] = await Promise.all([get("status.json"), get("latest.json"), get("ideas.json"),
      get("history.json"), fetch("config.json").then((r) => r.ok ? r.json() : {}).catch(() => ({}))]);
    if (cfg.site_title) { document.title = cfg.site_title; $("#title").textContent = cfg.site_title; }
    if (status && !status.ok) banner(status.at ? `<b>Last update didn't work</b> (${esc(when(status.at))}): ${esc(status.message)}` : esc(status.message));
    if (status && status.sample) banner(`<b>Sample data.</b> ${esc(status.message)}`);
    if (!L) {
      $("#updated").textContent = "No data yet";
      if (!status) banner("No data yet. Follow SETUP.md, then run the <b>Update channel stats</b> workflow once.");
      return;
    }
    const c = L.channel;
    $("#title").textContent = c.title + " · Dashboard";
    document.title = c.title + " · Dashboard";
    const h = $("#handle"); h.textContent = c.handle || "YouTube"; h.href = c.handle ? `https://www.youtube.com/${c.handle}` : `https://www.youtube.com/channel/${c.id}`;
    $("#updated").textContent = "Updated " + when(L.generated_at);
    const av = $("#avatar");
    if (c.avatar && /^https:\/\//.test(c.avatar)) av.style.backgroundImage = `url("${c.avatar}")`; else av.textContent = (c.title || "?").slice(0, 1);

    const g = L.gains, shorts = L.formats.shorts, longs = L.formats.long;
    const lastUp = L.last_upload ? Math.floor((Date.now() - new Date(L.last_upload)) / 864e5) : null;
    $("#tiles").innerHTML = [
      ["Subscribers", c.subscribers == null ? "Hidden" : num(c.subscribers), `${delta(g.subscribers["24h"], "in 24 h")} · ${delta(g.subscribers["7d"], "in 7 days")}`],
      ["Total views", num(c.views), `${delta(g.views["24h"], "in 24 h")} · ${delta(g.views["7d"], "in 7 days")}`],
      ["Public videos", num(shorts.count + longs.count), `${shorts.count} Shorts · ${longs.count} long`],
      ["Last upload", lastUp == null ? "–" : lastUp === 0 ? "Today" : `${lastUp} day${lastUp === 1 ? "" : "s"} ago`, `${L.ypp.uploads_90_days} uploads in the last 90 days`],
    ].map(([l, v, d]) => `<div class="tile"><div class="label">${l}</div><div class="value">${v}</div><div class="delta">${d}</div></div>`).join("");

    const pts = (H && H.channel) || [];
    lineChart("#chart-subs", pts.map((p) => ({ x: Date.parse(p.t), y: p.subs })), "subscribers");
    lineChart("#chart-views", pts.map((p) => ({ x: Date.parse(p.t), y: p.views })), "views");
    renderYpp(L);
    if (I) { renderIdeas(I, L); renderSubs(I); }
    renderWorking(L);
    renderTable(L);
    document.querySelectorAll("#vtable th").forEach((th) => th.addEventListener("click", () => {
      const k = th.dataset.k; sortDir = sortKey === k ? -sortDir : -1; sortKey = k; renderTable(L);
    }));
    document.querySelectorAll(".filters button").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll(".filters button").forEach((x) => x.classList.toggle("on", x === b));
      filt = b.dataset.f; renderTable(L);
    }));
    const qs = (L.comments || []).filter((q) => q.text.includes("?")).slice(0, 8);
    if (qs.length) {
      $("#questions").hidden = false;
      $("#qlist").innerHTML = qs.map((q) => `<div class="q">${esc(q.text)}<div class="on">on “${esc(q.video_title)}”${q.likes ? ` · ${q.likes} likes` : ""}</div></div>`).join("");
    }
  }
  main();
})();
