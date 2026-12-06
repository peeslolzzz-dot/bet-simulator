// Makes the short vertical videos (1080×1920 MP4, for TikTok, Reels and Shorts) from the published
// match data, with no one at the keyboard. Run by .github/workflows/videos.yml:
//   vite-node scripts/videos.ts <live.json> <out dir> [predictions|results|auto]
// "auto" makes the predictions video when at least 3 priced matches kick off in the next 36
// hours, and the results video on Mondays. Each video gets a .txt with the post text.
// Needs Playwright's Chromium and ffmpeg.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Fixture } from '../src/core/types';
import { caption, predictionsPlan, resultsPlan } from '../src/video/plan';
import { predictionsVideo, resultsVideo } from '../src/video/scenes';

const [file, outDir, kind = 'auto'] = process.argv.slice(2);
if (!outDir) {
  console.error('usage: videos.ts <live.json> <out dir> [predictions|results|auto]');
  process.exit(2);
}
const FPS = 30;
const site = process.env.SITE_LABEL || 'peeslolzzz-dot.github.io/bet-simulator';
const now = Number(process.env.NOW_MS) || Date.now();
const fixtures: Fixture[] = JSON.parse(readFileSync(file, 'utf8')).fixtures;
const day = new Date(now).toISOString().slice(0, 10);
mkdirSync(outDir, { recursive: true });

const jobs: { name: string; html: string; duration: number; text: string }[] = [];
const preds = predictionsPlan(fixtures, now);
if (kind === 'predictions' || (kind === 'auto' && preds.length >= 3)) {
  if (preds.length) jobs.push({ name: `${day}-predictions`, ...predictionsVideo(preds, site, now), text: caption('predictions', preds, site) });
}
const results = resultsPlan(fixtures, now);
if (kind === 'results' || (kind === 'auto' && new Date(now).getUTCDay() === 1 && results.length >= 4)) {
  if (results.length) jobs.push({ name: `${day}-results`, ...resultsVideo(results, site), text: caption('results', results, site) });
}
if (!jobs.length) {
  console.log('Nothing to film today.');
  process.exit(0);
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
for (const job of jobs) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  await page.setContent(job.html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const out = join(outDir, `${job.name}.mp4`);
  // frames go straight into ffmpeg; a silent sound track keeps every app happy
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-shortest', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise<void>((ok, fail) => ff.on('close', (c) => (c === 0 ? ok() : fail(new Error(`ffmpeg ${c}`)))));
  const frames = Math.ceil(job.duration * FPS);
  for (let i = 0; i < frames; i++) {
    await page.evaluate((t) => (window as any).render(t), i / FPS);
    const jpg = await page.screenshot({ type: 'jpeg', quality: 92 });
    if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await done;
  await page.screenshot({ path: join(outDir, `${job.name}.jpg`), type: 'jpeg', quality: 85 }); // cover
  writeFileSync(join(outDir, `${job.name}.txt`), job.text + '\n');
  await page.close();
  console.log(`${out}: ${job.duration.toFixed(1)} s`);
}
await browser.close();
