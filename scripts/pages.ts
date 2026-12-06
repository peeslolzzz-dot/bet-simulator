// Writes the search-engine pages next to the app (see src/pages/site.ts):
//   vite-node scripts/pages.ts <live.json> <dist dir> [https://origin]
// Pages of matches that have left the data file are kept (the workflow copies the published ones
// back first) for 120 days, so the archive keeps growing; sitemap.xml and robots.txt list them all.
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fixture } from '../src/core/types';
import { GUIDES, guidesIndexBody } from '../src/pages/guides';
import { frame, indexPage, matchPage, pageFixtures, pageName, sitemap, type Tables } from '../src/pages/site';

const [file, dist, origin = 'https://playpitchwise.com'] = process.argv.slice(2);
if (!dist) {
  console.error('usage: pages.ts <live.json> <dist dir> [origin]');
  process.exit(2);
}
const now = Number(process.env.NOW_MS) || Date.now();
const data = JSON.parse(readFileSync(file, 'utf8')) as { fixtures: Fixture[]; tables?: Tables };
const site = { origin: origin.replace(/\/$/, '') };
const dir = join(dist, 'predictions');
mkdirSync(dir, { recursive: true });

const list = pageFixtures(data.fixtures);
const fresh = new Set(list.map((f) => `${pageName(f)}.html`));
for (const f of list) writeFileSync(join(dir, `${pageName(f)}.html`), matchPage(f, site, data.tables ?? {}, now));
writeFileSync(join(dir, 'index.html'), indexPage(list, site, now));

// the guides
const gdir = join(dist, 'guides');
mkdirSync(gdir, { recursive: true });
for (const g of GUIDES) writeFileSync(join(gdir, `${g.slug}.html`), frame({ site, path: `guides/${g.slug}.html`, title: `${g.title} | Pitchwise`, description: g.description, body: g.body, depth: 1 }));
writeFileSync(join(gdir, 'index.html'), frame({ site, path: 'guides/', title: 'Guides: how football odds, margins and accumulators really work | Pitchwise', description: 'Plain-English guides to football odds: reading prices, the bookmaker margin, why accumulators are bad value and why betting loses money in the long run.', body: guidesIndexBody(), depth: 1 }));

// keep 120 days of match pages
const cutoff = new Date(now - 120 * 86400_000).toISOString().slice(0, 10);
const pages: { path: string; modified?: number }[] = [];
for (const n of readdirSync(dir)) {
  const m = n.match(/(\d{4}-\d{2}-\d{2})\.html$/);
  if (!m) continue;
  if (m[1] < cutoff) {
    unlinkSync(join(dir, n));
    continue;
  }
  pages.push({ path: `predictions/${n}`, modified: fresh.has(n) ? now : undefined });
}
const guides = ['index.html', ...GUIDES.map((g) => `${g.slug}.html`)];
const all = [
  { path: '', modified: now },
  { path: 'predictions/', modified: now },
  ...guides.map((n) => ({ path: n === 'index.html' ? 'guides/' : `guides/${n}` })),
  { path: 'privacy.html' },
  ...pages.sort((a, b) => a.path.localeCompare(b.path)),
];
writeFileSync(join(dist, 'sitemap.xml'), sitemap(site, all));
writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /data/\n\nSitemap: ${site.origin}/sitemap.xml\n`);
console.log(`${list.length} match pages written, ${pages.length} in the archive`);
