// The page each short video is filmed from: 1080×1920 scenes, drawn for any moment t by
// window.render(t), so every frame is exact (scripts/videos.ts screenshots it 30 times a second).
import { favouritesProfit, leagueName, type MatchCard, type ResultCard, type Side } from './plan';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const pct = (x: number) => Math.round(x * 100);
const money = (x: number) => `${x < 0 ? '−' : '+'}$${Math.abs(Math.round(x)).toLocaleString('en-US')}`;

const LOGO = `<svg viewBox="0 0 32 32" width="64" height="64"><rect width="32" height="32" rx="8" fill="#172019"/><rect x="6" y="7" width="20" height="18" rx="2" fill="none" stroke="#c6f45a" stroke-width="2"/><line x1="16" y1="7" x2="16" y2="25" stroke="#c6f45a" stroke-width="2"/><circle cx="16" cy="16" r="3.2" fill="none" stroke="#c6f45a" stroke-width="2"/></svg>`;

interface Scene {
  dur: number;
  html: string;
}

function when(t: number) {
  const d = new Date(t);
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  return `${day} · ${time} CET`;
}

const pill = (c: MatchCard) => {
  const l = leagueName(c.league);
  return `<div class="pill"><span class="dot" style="background:${l.color}"></span>${esc(l.name)}</div>`;
};

function bars(c: MatchCard, highlight?: Side) {
  const rows: [Side, string][] = [
    ['H', `${c.home} win`],
    ['D', 'Draw'],
    ['A', `${c.away} win`],
  ];
  const top = (['H', 'D', 'A'] as Side[]).reduce((b, s) => (c.p[s] > c.p[b] ? s : b), 'H' as Side);
  return rows
    .map(
      ([s, label], i) => `<div class="row">
  <div class="rowhead"><span class="rl">${esc(label)}</span><span class="rv"><span data-count="${pct(c.p[s])}" data-delay="${0.35 + i * 0.12}">0</span>%</span></div>
  <div class="track"><div class="bar ${s === (highlight ?? top) ? 'hot' : ''}" data-w="${(c.p[s] * 100).toFixed(1)}" data-delay="${0.35 + i * 0.12}"></div></div>
</div>`,
    )
    .join('');
}

function intro(kicker: string, title: string, sub: string): Scene {
  return {
    dur: 2.6,
    html: `<div class="center">
  <div class="kicker" data-pop="0.1">${esc(kicker)}</div>
  <h1 class="title" data-pop="0.25">${title}</h1>
  <p class="sub" data-pop="0.55">${esc(sub)}</p>
</div>`,
  };
}

function prediction(c: MatchCard, i: number, n: number): Scene {
  return {
    dur: 3.6,
    html: `<div class="card">
  <div class="meta">${pill(c)}<span class="count">${i + 1}/${n}</span></div>
  <div class="when">${esc(when(c.kickoff))}</div>
  <div class="teams"><div class="team" data-pop="0.05">${esc(c.home)}</div><div class="vs">vs</div><div class="team" data-pop="0.15">${esc(c.away)}</div></div>
  <div class="bars">${bars(c)}</div>
  ${c.score ? `<div class="score" data-pop="1.3">Most likely score <b>${esc(c.score.replace('-', '–'))}</b></div>` : ''}
  <div class="odds" data-pop="1.5">Pitchwise odds&nbsp; ${c.odds.H.toFixed(2)} · ${c.odds.D.toFixed(2)} · ${c.odds.A.toFixed(2)}</div>
</div>`,
  };
}

function result(c: ResultCard, i: number, n: number): Scene {
  const fav = c.pick === 'D' ? 'a draw' : c.pick === 'H' ? c.home : c.away;
  return {
    dur: 3.0,
    html: `<div class="card">
  <div class="meta">${pill(c)}<span class="count">${i + 1}/${n}</span></div>
  <div class="final"><div class="fteam">${esc(c.home)}</div><div class="fscore" data-pop="0.1">${c.final.home}–${c.final.away}</div><div class="fteam">${esc(c.away)}</div></div>
  <div class="fav" data-pop="0.5">Model's favourite: <b>${esc(fav)}</b> (${pct(c.p[c.pick])}%)</div>
  <div class="stamp ${c.hit ? 'ok' : 'no'}" data-stamp="1.1">${c.hit ? '✓' : '✗'}</div>
</div>`,
  };
}

function outro(site: string, line: string): Scene {
  return {
    dur: 3.4,
    html: `<div class="center">
  <div data-pop="0.05">${LOGO.replace(/64/g, '150')}</div>
  <h1 class="title small" data-pop="0.2">${esc(line)}</h1>
  <div class="site" data-pop="0.5">${esc(site)}</div>
  <p class="sub" data-pop="0.8">Free · virtual money only · no real money · 18+</p>
</div>`,
  };
}

export function predictionsVideo(cards: MatchCard[], site: string, now: number) {
  const days = [...new Set(cards.map((c) => new Date(c.kickoff).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Europe/Paris' })))];
  const today = new Date(now).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Europe/Paris' });
  const kicker = days.length === 1 && days[0] === today ? "Today's matches" : days.join(' & ');
  return page([
    intro(kicker, 'What our model<br>expects', 'Chances from a goals model. Not tips: just maths.'),
    ...cards.map((c, i) => prediction(c, i, cards.length)),
    outro(site, 'Make your own predictions'),
  ]);
}

export function resultsVideo(cards: ResultCard[], site: string) {
  const hits = cards.filter((c) => c.hit).length;
  const profit = favouritesProfit(cards);
  const summary: Scene = {
    dur: 4.6,
    html: `<div class="center">
  <div class="kicker" data-pop="0.05">This week</div>
  <h1 class="title" data-pop="0.2"><span data-count="${hits}" data-delay="0.3">0</span> of ${cards.length}<br>favourites won</h1>
  <p class="sub big" data-pop="1.2">$100 on every favourite at our odds:</p>
  <div class="profit ${profit < 0 ? 'neg' : 'pos'}" data-pop="1.6">${money(profit)}</div>
  <p class="sub" data-pop="2.4">${profit < 0 ? 'That is the bookmaker’s margin at work.' : 'A good week. Over a season, the margin wins.'}</p>
</div>`,
  };
  return page([intro('Last 7 days', 'How did our<br>model do?', 'The favourite by our numbers, and the final score.'), ...cards.map((c, i) => result(c, i, cards.length)), summary, outro(site, 'Try beating the model')]);
}

function page(scenes: Scene[]) {
  let at = 0;
  const timed = scenes.map((s) => ({ ...s, start: (at += s.dur) - s.dur }));
  const duration = at;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1080px;height:1920px;overflow:hidden;background:#0a0f0c;color:#e8f0ea;font-family:Inter,'Inter Display',system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
body{background:radial-gradient(1200px 900px at 50% -10%,rgba(198,244,90,.16),transparent 60%),radial-gradient(900px 700px at 100% 110%,rgba(124,196,255,.08),transparent 60%),#0a0f0c}
.top{position:absolute;top:90px;left:80px;right:80px;display:flex;align-items:center;gap:22px;font-size:46px;font-weight:700;letter-spacing:-.5px}
.foot{position:absolute;bottom:110px;left:0;right:0;text-align:center;font-size:30px;color:#93a59a}
.scene{position:absolute;inset:0;display:none}
.center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 80px;gap:34px}
.kicker{font-size:40px;font-weight:700;color:#c6f45a;text-transform:uppercase;letter-spacing:4px}
.title{font-size:118px;line-height:1.02;font-weight:800;letter-spacing:-3px}
.title.small{font-size:84px;letter-spacing:-2px}
.sub{font-size:40px;color:#93a59a;line-height:1.35;max-width:880px}
.sub.big{font-size:46px;color:#e8f0ea}
.site{font-size:64px;font-weight:800;color:#0e1608;background:#c6f45a;border-radius:28px;padding:22px 44px}
.profit{font-size:150px;font-weight:800;letter-spacing:-4px}
.profit.neg{color:#ff6b6b}.profit.pos{color:#3ddc84}
.card{position:absolute;left:70px;right:70px;top:260px;bottom:240px;background:#111814;border:2px solid #233128;border-radius:48px;padding:64px 60px;display:flex;flex-direction:column;gap:30px}
.meta{display:flex;justify-content:space-between;align-items:center}
.pill{display:inline-flex;align-items:center;gap:16px;font-size:38px;font-weight:600;border:2px solid #2e3f34;border-radius:99px;padding:12px 30px}
.dot{width:20px;height:20px;border-radius:50%}
.count{font-size:34px;color:#93a59a;font-weight:600}
.when{font-size:36px;color:#93a59a}
.teams{display:flex;flex-direction:column;gap:6px;margin:16px 0 10px}
.team{font-size:92px;font-weight:800;letter-spacing:-2.5px;line-height:1.05}
.vs{font-size:36px;color:#93a59a;font-weight:600}
.bars{display:flex;flex-direction:column;gap:30px}
.rowhead{display:flex;justify-content:space-between;font-size:40px;margin-bottom:12px}
.rl{color:#c9d6cd;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:700px}
.rv{font-weight:800}
.track{height:34px;background:#172019;border-radius:18px;overflow:hidden}
.bar{height:100%;width:0;background:#2e3f34;border-radius:18px}
.bar.hot{background:#c6f45a}
.score{font-size:42px;color:#c9d6cd;margin-top:auto}.score b{color:#e8f0ea;font-size:56px;margin-left:12px}
.odds{font-size:34px;color:#93a59a}
.final{display:flex;flex-direction:column;align-items:center;gap:20px;margin-top:70px;text-align:center}
.fteam{font-size:74px;font-weight:800;letter-spacing:-2px;line-height:1.05}
.fscore{font-size:200px;font-weight:800;letter-spacing:-6px;color:#c6f45a;line-height:1}
.fav{font-size:44px;color:#c9d6cd;text-align:center;margin-top:30px}.fav b{color:#e8f0ea}
.stamp{align-self:center;margin-top:auto;width:220px;height:220px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:140px;font-weight:800}
.stamp.ok{background:rgba(61,220,132,.15);color:#3ddc84;border:6px solid #3ddc84}
.stamp.no{background:rgba(255,107,107,.12);color:#ff6b6b;border:6px solid #ff6b6b}
</style></head><body>
<div class="top">${LOGO}<span>Pitchwise</span></div>
${timed.map((s, i) => `<section class="scene" id="s${i}" data-start="${s.start}" data-dur="${s.dur}">${s.html}</section>`).join('\n')}
<div class="foot">Virtual money only · no real money · 18+</div>
<script>
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
window.render = (t) => {
  for (const s of document.querySelectorAll('.scene')) {
    const local = t - Number(s.dataset.start), dur = Number(s.dataset.dur);
    if (local < 0 || local >= dur) { s.style.display = 'none'; continue; }
    s.style.display = 'block';
    const fade = Math.min(1, local / 0.25, (dur - local) / 0.25);
    s.style.opacity = String(fade);
    for (const el of s.querySelectorAll('[data-pop]')) {
      const u = ease((local - Number(el.dataset.pop)) / 0.45);
      el.style.opacity = String(u);
      el.style.transform = 'translateY(' + (1 - u) * 40 + 'px)';
    }
    for (const el of s.querySelectorAll('[data-w]')) el.style.width = Number(el.dataset.w) * ease((local - Number(el.dataset.delay)) / 1.0) + '%';
    for (const el of s.querySelectorAll('[data-count]')) el.textContent = String(Math.round(Number(el.dataset.count) * ease((local - Number(el.dataset.delay)) / 1.0)));
    for (const el of s.querySelectorAll('[data-stamp]')) {
      const x = (local - Number(el.dataset.stamp)) / 0.35;
      const u = Math.min(1, Math.max(0, x));
      el.style.opacity = String(u);
      el.style.transform = 'scale(' + (u < 1 ? 1.6 - 0.6 * ease(x) : 1) + ')';
    }
  }
};
window.render(0);
</script></body></html>`;
  return { html, duration };
}
