// Plain HTML pages for search engines and link sharing, built from the published match data on
// every publish (scripts/pages.ts): one prediction page per match, an index of them, and the
// sitemap. They show the same numbers as the app and link into it to play with virtual money.
import { LEAGUE } from '../core/leagues';
import type { Fixture, LeagueCode } from '../core/types';

export const ADSENSE_CLIENT = 'ca-pub-1307208402489049';
const TZ = 'Europe/London';
const H = 3600_000;

export interface Row {
  rank: number;
  team: string;
  played: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
  form?: string;
}
export type Tables = Partial<Record<LeagueCode, Row[]>>;

const esc = (s: string | number) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pct = (p: number) => `${Math.round(p * 100)}%`;
const odds = (o: number) => o.toFixed(2);

export function slugify(s: string) {
  return s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The date of the match in UK time, "2026-12-12". */
export function ukDate(ts: number) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts);
}
const longDate = (ts: number) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(ts);
const shortDate = (ts: number) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'short' }).format(ts);
const ukTime = (ts: number) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(ts);

export function pageName(f: Fixture) {
  return `${slugify(f.home.name)}-vs-${slugify(f.away.name)}-${ukDate(f.kickoff)}`;
}

/** Matches worth a page: the ones the app shows, with prices for the result. */
export function pageFixtures(list: Fixture[]) {
  return list.filter((f) => !f.ref?.hiddenBy && ['scheduled', 'live', 'finished'].includes(f.status) && ['H', 'D', 'A'].every((s) => f.selections.some((x) => x.key === `1X2:${s}`)));
}

// ---------- numbers for one match ----------

interface Numbers {
  p: { H: number; D: number; A: number };
  price: { H: number; D: number; A: number };
  margin: number;
  scores: { score: string; p: number }[];
  over: { line: string; p: number }[];
  btts?: number;
  xg?: { h: number; a: number };
  corners?: { h: number; a: number };
  cards?: { h: number; a: number };
  scorers: { name: string; team: string; p: number; price: number }[];
}

function numbers(f: Fixture): Numbers {
  const sel = (k: string) => f.selections.find((x) => x.key === k);
  const prob = (k: string) => {
    const s = sel(k);
    return s ? s.fair ?? 1 / s.odds : undefined;
  };
  const raw = { H: prob('1X2:H')!, D: prob('1X2:D')!, A: prob('1X2:A')! };
  const sum = raw.H + raw.D + raw.A;
  const price = { H: sel('1X2:H')!.odds, D: sel('1X2:D')!.odds, A: sel('1X2:A')!.odds };
  const cs = f.selections.filter((x) => /^CS:\d+-\d+$/.test(x.key)).map((x) => ({ score: x.key.slice(3), p: x.fair ?? 1 / x.odds }));
  const csSum = cs.reduce((s, x) => s + x.p, 0);
  const over = ['1.5', '2.5', '3.5']
    .map((line) => {
      const o = prob(`OU:${line}:O`);
      const u = prob(`OU:${line}:U`);
      return o !== undefined && u !== undefined ? { line, p: o / (o + u) } : null;
    })
    .filter((x): x is { line: string; p: number } => !!x);
  const by = prob('BTTS:Y');
  const bn = prob('BTTS:N');
  const players = new Map((f.players ?? []).map((p) => [p.id, p]));
  const scorers = f.selections
    .filter((x) => x.key.startsWith('SC:ANY:'))
    .map((x) => {
      const pl = players.get(x.key.slice(7));
      return pl ? { name: pl.name, team: pl.team === 'H' ? f.home.name : f.away.name, p: x.fair ?? 1 / x.odds, price: x.odds } : null;
    })
    .filter((x): x is Numbers['scorers'][number] => !!x)
    .sort((a, b) => b.p - a.p)
    .slice(0, 6);
  return {
    p: { H: raw.H / sum, D: raw.D / sum, A: raw.A / sum },
    price,
    margin: 1 / price.H + 1 / price.D + 1 / price.A - 1,
    scores: cs
      .map((x) => ({ ...x, p: x.p / (csSum > 1 ? csSum : 1) }))
      .sort((a, b) => b.p - a.p)
      .slice(0, 6),
    over,
    btts: by !== undefined && bn !== undefined ? by / (by + bn) : undefined,
    xg: f.model ? { h: f.model.lh, a: f.model.la } : undefined,
    corners: f.props?.corners,
    cards: f.props?.cards,
    scorers,
  };
}

/** A few sentences that read the numbers, so the page says something and not only shows tables. */
function verdict(f: Fixture, n: Numbers): string {
  const { home, away } = { home: f.home.name, away: f.away.name };
  const fav = n.p.H >= n.p.A ? { name: home, p: n.p.H, other: away, q: n.p.A } : { name: away, p: n.p.A, other: home, q: n.p.H };
  const out: string[] = [];
  if (fav.p - fav.q < 0.06) out.push(`Too close to call: ${home} win ${pct(n.p.H)} of the time and ${away} ${pct(n.p.A)}, with the draw at ${pct(n.p.D)}.`);
  else {
    const how = fav.p >= 0.62 ? 'clear favourites' : fav.p >= 0.48 ? 'favourites' : 'slight favourites';
    out.push(`${fav.name} are ${how}, winning this match ${pct(fav.p)} of the time against ${pct(fav.q)} for ${fav.other}; the draw is ${pct(n.p.D)}.`);
    if (fav.p < 0.5) out.push(`Even so, ${fav.name} fail to win more often than not (${pct(1 - fav.p)}).`);
  }
  if (n.xg) {
    const total = n.xg.h + n.xg.a;
    const kind = total >= 3.1 ? 'plenty of goals' : total <= 2.3 ? 'a tight, low-scoring game' : 'an average number of goals';
    out.push(`The goals model expects ${kind}: ${n.xg.h.toFixed(1)} for ${home} and ${n.xg.a.toFixed(1)} for ${away}.`);
  }
  if (n.scores[0]) out.push(`The single most likely score is ${n.scores[0].score.replace('-', '–')}, yet it only happens ${pct(n.scores[0].p)} of the time, which is why correct scores pay so much and so rarely.`);
  return out.join(' ');
}

// ---------- page frame ----------

export interface Site {
  /** "https://playpitchwise.com", no slash at the end. */
  origin: string;
}

export function frame(o: { site: Site; path: string; title: string; description: string; body: string; jsonld?: object; depth: number }) {
  const up = '../'.repeat(o.depth);
  return `<!doctype html>
<html lang="en">
<head>
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}" crossorigin="anonymous"></script>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description)}" />
<link rel="canonical" href="${o.site.origin}/${o.path}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Pitchwise" />
<meta property="og:title" content="${esc(o.title)}" />
<meta property="og:description" content="${esc(o.description)}" />
<meta property="og:url" content="${o.site.origin}/${o.path}" />
<meta property="og:image" content="${o.site.origin}/og.png" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="theme-color" content="#0a0f0c" />
<link rel="icon" href="${up}icon.svg" type="image/svg+xml" />
<link rel="stylesheet" href="${up}site.css" />
${o.jsonld ? `<script type="application/ld+json">${JSON.stringify(o.jsonld).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<header class="top"><div class="wrap">
<a class="brand" href="${up}"><img src="${up}icon.svg" alt="" width="28" height="28" />Pitchwise</a>
<nav><a href="${up}predictions/">Predictions</a><a href="${up}guides/">Guides</a><a class="play" href="${up}">Play free</a></nav>
</div></header>
<main class="wrap">
${o.body}
</main>
<footer class="wrap">
<p><strong>Virtual money only.</strong> Pitchwise is a free football prediction game: you cannot deposit, win or lose real money. Predictions are a model's chances, not tips. If gambling is causing you problems, <a href="https://www.gamblingtherapy.org/">Gambling Therapy</a> offers free, confidential help in many languages.</p>
<p><a href="${up}predictions/">All predictions</a> · <a href="${up}guides/">Guides</a> · <a href="${up}privacy.html">Privacy</a> · 18+</p>
</footer>
<script>for(const t of document.querySelectorAll('time[data-local]')){const d=new Date(t.dateTime);t.textContent=d.toLocaleString(undefined,{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' your time'}</script>
</body>
</html>
`;
}

const bar = (label: string, p: number, sub: string) =>
  `<div class="bar"><div class="bar-l"><span>${esc(label)}</span><b>${pct(p)}</b></div><div class="track"><i style="width:${(p * 100).toFixed(1)}%"></i></div><div class="bar-s">${sub}</div></div>`;

function tableRows(f: Fixture, tables: Tables): string {
  const rows = tables[f.league];
  if (!rows?.length) return '';
  const norm = (s: string) => slugify(s).replace(/\b(fc|afc|cf|sk|fk|bk|ac|as|ssc|club|calcio)\b/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const find = (name: string) => rows.find((r) => norm(r.team) === norm(name)) ?? rows.find((r) => norm(r.team).includes(norm(name)) || norm(name).includes(norm(r.team)));
  const h = find(f.home.name);
  const a = find(f.away.name);
  if (!h || !a) return '';
  const line = (r: Row, name: string) =>
    `<tr><td>${r.rank}</td><th>${esc(name)}</th><td>${r.played}</td><td>${r.w}-${r.d}-${r.l}</td><td>${r.gf}:${r.ga}</td><td><b>${r.pts}</b></td><td class="form">${esc(r.form ?? '')}</td></tr>`;
  return `<section><h2>League table</h2><div class="scroll"><table class="tbl"><thead><tr><th>#</th><th>Team</th><th>P</th><th>W-D-L</th><th>Goals</th><th>Pts</th><th>Form</th></tr></thead><tbody>${line(h, f.home.name)}${line(a, f.away.name)}</tbody></table></div><p class="muted">Form is the last five league games, newest last.</p></section>`;
}

export function matchPage(f: Fixture, site: Site, tables: Tables, now: number): string {
  const n = numbers(f);
  const lg = LEAGUE[f.league];
  const home = f.home.name;
  const away = f.away.name;
  const name = pageName(f);
  const date = longDate(f.kickoff);
  const done = f.status === 'finished' && f.score;
  const pick = n.p.H >= n.p.D && n.p.H >= n.p.A ? 'H' : n.p.A >= n.p.D ? 'A' : 'D';
  const pickName = { H: `${home} to win`, D: 'a draw', A: `${away} to win` }[pick];
  const title = done
    ? `${home} ${f.score!.home}–${f.score!.away} ${away}: result and pre-match prediction (${lg.name}, ${shortDate(f.kickoff)})`
    : `${home} vs ${away} prediction, odds and likely score – ${lg.name}, ${shortDate(f.kickoff)}`;
  const description = `${home} vs ${away}, ${lg.name}, ${date}: ${home} win ${pct(n.p.H)}, draw ${pct(n.p.D)}, ${away} win ${pct(n.p.A)}${n.scores[0] ? `; most likely score ${n.scores[0].score}` : ''}. Free predictions with virtual money.`;

  let result = '';
  if (done) {
    const { home: g1, away: g2 } = f.score!;
    const res = g1 > g2 ? 'H' : g1 < g2 ? 'A' : 'D';
    result = `<div class="result"><div class="muted">Full time</div><div class="score">${esc(home)} <b>${g1}–${g2}</b> ${esc(away)}</div><p>Before kick-off the model's most likely outcome was ${esc(pickName)} (${pct(n.p[pick])}). ${res === pick ? 'It happened.' : `It did not: the result it gave ${pct(n.p[res])} came in.`} A ${pct(n.p[pick])} chance still fails ${pct(1 - n.p[pick])} of the time.</p></div>`;
  } else if (f.status === 'live' || f.kickoff <= now) {
    result = `<div class="result"><b>This match is being played now.</b> <a href="../?match=${encodeURIComponent(f.id)}">Follow it in the app</a>: the prices move with the score.</div>`;
  }

  const goals = n.over.length || n.btts !== undefined
    ? `<section><h2>Goals</h2><div class="grid">${n.over.map((o) => `<div class="stat"><span>Over ${o.line} goals</span><b>${pct(o.p)}</b></div>`).join('')}${n.btts !== undefined ? `<div class="stat"><span>Both teams score</span><b>${pct(n.btts)}</b></div>` : ''}${n.xg ? `<div class="stat"><span>Expected goals</span><b>${n.xg.h.toFixed(2)} – ${n.xg.a.toFixed(2)}</b></div>` : ''}</div></section>`
    : '';
  const scores = n.scores.length
    ? `<section><h2>Most likely scores</h2><div class="grid">${n.scores.map((s) => `<div class="stat"><span>${esc(s.score.replace('-', '–'))}</span><b>${pct(s.p)}</b></div>`).join('')}</div></section>`
    : '';
  const props = n.corners || n.cards
    ? `<section><h2>Corners and cards</h2><div class="grid">${n.corners ? `<div class="stat"><span>Expected corners</span><b>${n.corners.h.toFixed(1)} – ${n.corners.a.toFixed(1)}</b></div><div class="stat"><span>Total corners</span><b>${(n.corners.h + n.corners.a).toFixed(1)}</b></div>` : ''}${n.cards ? `<div class="stat"><span>Expected cards</span><b>${n.cards.h.toFixed(1)} – ${n.cards.a.toFixed(1)}</b></div>` : ''}</div><p class="muted">Averages from both teams' recent matches, home team first.</p></section>`
    : '';
  const scorers = n.scorers.length
    ? `<section><h2>Most likely goalscorers</h2><div class="scroll"><table class="tbl"><thead><tr><th>Player</th><th>Team</th><th>Scores</th><th>App price</th></tr></thead><tbody>${n.scorers.map((s) => `<tr><th>${esc(s.name)}</th><td>${esc(s.team)}</td><td><b>${pct(s.p)}</b></td><td>${odds(s.price)}</td></tr>`).join('')}</tbody></table></div><p class="muted">Chance to score at any time, if he plays.</p></section>`
    : '';
  const sum = 1 / n.price.H + 1 / n.price.D + 1 / n.price.A;

  const body = `
<p class="crumbs"><a href="../predictions/">Predictions</a> › ${esc(lg.name)}</p>
<h1>${esc(home)} vs ${esc(away)}${done ? '' : ' prediction'}</h1>
<p class="meta">${esc(lg.name)} · ${esc(date)}, ${ukTime(f.kickoff)} UK time · <time data-local datetime="${new Date(f.kickoff).toISOString()}"></time></p>
${result}
<section><h2>Who wins?</h2>
${bar(`${home} win`, n.p.H, `Fair odds ${odds(1 / n.p.H)} · app price ${odds(n.price.H)}`)}
${bar('Draw', n.p.D, `Fair odds ${odds(1 / n.p.D)} · app price ${odds(n.price.D)}`)}
${bar(`${away} win`, n.p.A, `Fair odds ${odds(1 / n.p.A)} · app price ${odds(n.price.A)}`)}
<p>${esc(verdict(f, n))}</p>
</section>
${done ? '' : `<p class="cta"><a class="btn" href="../?match=${encodeURIComponent(f.id)}">Predict ${esc(home)}–${esc(away)} with virtual money</a><span class="muted">Free, no sign-up, no real money.</span></p>`}
${goals}
${scores}
${props}
${scorers}
${tableRows(f, tables)}
<section><h2>What the price really means</h2>
<p>The app's three prices are ${odds(n.price.H)}, ${odds(n.price.D)} and ${odds(n.price.A)}. Turn each into a chance (1 ÷ price) and they add up to ${Math.round(sum * 100)}%, not 100%. The extra ${(n.margin * 100).toFixed(1)}% is the margin: the same cut a real bookmaker builds into every price, which is how it wins in the long run whatever the result. <a href="../guides/bookmaker-margin.html">How the margin works</a>.</p>
</section>
<p class="muted">How these numbers are made: the chances come from betting-market prices with the margin taken out where they exist, and otherwise from a goals model built on each team's recent results and league table. They are estimates for a game, not advice, and football is unpredictable.</p>
`;
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    name: `${home} vs ${away}`,
    sport: 'Football',
    startDate: new Date(f.kickoff).toISOString(),
    eventStatus: 'https://schema.org/EventScheduled',
    superEvent: { '@type': 'SportsEvent', name: lg.name },
    homeTeam: { '@type': 'SportsTeam', name: home },
    awayTeam: { '@type': 'SportsTeam', name: away },
    url: `${site.origin}/predictions/${name}.html`,
  };
  return frame({ site, path: `predictions/${name}.html`, title, description, body, jsonld, depth: 1 });
}

export function indexPage(list: Fixture[], site: Site, now: number): string {
  const upcoming = list.filter((f) => f.status !== 'finished' && f.kickoff > now - 2 * H).sort((a, b) => a.kickoff - b.kickoff);
  const done = list.filter((f) => f.status === 'finished' && f.score).sort((a, b) => b.kickoff - a.kickoff);
  const days = new Map<string, Fixture[]>();
  for (const f of upcoming) days.set(longDate(f.kickoff), [...(days.get(longDate(f.kickoff)) ?? []), f]);
  const item = (f: Fixture) => {
    const n = numbers(f);
    const right = f.status === 'finished' && f.score ? `<b>${f.score.home}–${f.score.away}</b>` : `<span class="pp"><i>${pct(n.p.H)}</i><i>${pct(n.p.D)}</i><i>${pct(n.p.A)}</i></span>`;
    return `<li><a href="${pageName(f)}.html"><span class="lg" style="--c:${LEAGUE[f.league].color}">${esc(LEAGUE[f.league].short)}</span><span class="teams">${esc(f.home.name)} <em>vs</em> ${esc(f.away.name)}</span><span class="t">${f.status === 'finished' ? shortDate(f.kickoff) : ukTime(f.kickoff)}</span>${right}</a></li>`;
  };
  const body = `
<h1>Football predictions</h1>
<p class="lead">Win, draw and goals chances for the Premier League, Champions League, Europa League, Conference League, La Liga, Serie A, Bundesliga, Ligue 1, the Championship, Eliteserien and national teams, worked out by the Pitchwise model and updated through the day. Open a match for likely scores, goalscorers, corners and the league table, then try your own prediction in the app with virtual money.</p>
<p class="muted">Columns: home win · draw · away win. Times are UK time.</p>
${[...days].map(([d, fs]) => `<h2>${esc(d)}</h2><ul class="list">${fs.map(item).join('')}</ul>`).join('')}
${done.length ? `<h2>Recent results</h2><ul class="list">${done.map(item).join('')}</ul>` : ''}
<section><h2>Learn how odds work</h2><p>Every price hides a chance and a margin. Our short <a href="../guides/">guides</a> explain how to read odds, why accumulators are a bad deal and why betting loses money over time.</p></section>
`;
  return frame({
    site,
    path: 'predictions/',
    title: 'Football predictions today: Premier League, Champions League and more | Pitchwise',
    description: 'Free football predictions with win, draw, goals and correct score chances for the Premier League, Champions League, Europa League, La Liga, Serie A, Bundesliga, Ligue 1, the Championship and national teams. Virtual money only.',
    body,
    depth: 1,
  });
}

export function sitemap(site: Site, paths: { path: string; modified?: number }[]): string {
  const day = (t?: number) => (t ? `<lastmod>${new Date(t).toISOString().slice(0, 10)}</lastmod>` : '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((p) => `<url><loc>${site.origin}/${p.path}</loc>${day(p.modified)}</url>`).join('\n')}
</urlset>
`;
}
