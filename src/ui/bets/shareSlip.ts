// "Share": draws a prediction as a tall picture (1080×1920, the size stories and TikTok use) and
// hands it to the phone's share sheet, or downloads it where sharing files is not supported.
import { LEAGUE } from '../../core/leagues';
import type { Bet } from '../../core/types';

export interface ShareText {
  title: string; // "My prediction" / "Won!"
  legs: { label: string; match: string; odds: string; result?: 'W' | 'L' | 'V'; color: string; score?: string }[];
  stake: [string, string];
  odds: [string, string];
  ret: [string, string];
  outcome?: 'won' | 'lost' | 'void';
  footer: string;
  site: string;
}

const W = 1080;
const HGT = 1920;
const C = { bg: '#0a0f0c', panel: '#111814', line: '#233128', ink: '#e8f0ea', muted: '#93a59a', chalk: '#c6f45a', chalkInk: '#0e1608', win: '#3ddc84', loss: '#ff6b6b' };
const MAX_LEGS = 8;

function fit(ctx: CanvasRenderingContext2D, s: string, max: number) {
  if (ctx.measureText(s).width <= max) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s + '…';
}

function round(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export async function drawSlip(s: ShareText): Promise<Blob> {
  await document.fonts.ready;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = HGT;
  const ctx = cv.getContext('2d')!;
  const font = (w: number, px: number) => `${w} ${px}px Inter, system-ui, sans-serif`;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, HGT);
  // centre circle, like the app icon
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(W - 40, 360, 220, 0, Math.PI * 2);
  ctx.stroke();

  // brand
  ctx.strokeStyle = C.chalk;
  ctx.lineWidth = 6;
  round(ctx, 80, 110, 88, 72, 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(124, 110);
  ctx.lineTo(124, 182);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(124, 146, 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = C.ink;
  ctx.font = font(700, 56);
  ctx.textBaseline = 'middle';
  ctx.fillText('Pitchwise', 196, 148);

  // the title, the legs and the totals sit in the middle of the space between brand and footer
  const legs = s.legs.slice(0, MAX_LEGS);
  const rowH = 132;
  const boxH = legs.length * rowH + (s.legs.length > MAX_LEGS ? 70 : 0) + 20;
  const block = 140 + boxH + 50 + 170;
  const top = Math.max(300, Math.round(240 + (1640 - 240 - block) / 2)) + 140;

  ctx.textBaseline = 'alphabetic';
  let size = 104;
  do ctx.font = font(800, size);
  while (ctx.measureText(s.title).width > W - 160 && (size -= 4) > 56);
  ctx.fillStyle = s.outcome === 'won' ? C.chalk : C.ink;
  ctx.fillText(fit(ctx, s.title, W - 160), 80, top - 60);

  ctx.fillStyle = C.panel;
  round(ctx, 60, top, W - 120, boxH, 36);
  ctx.fill();
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 3;
  ctx.stroke();
  legs.forEach((l, i) => {
    const y = top + 10 + i * rowH;
    if (i) {
      ctx.strokeStyle = C.line;
      ctx.beginPath();
      ctx.moveTo(100, y);
      ctx.lineTo(W - 100, y);
      ctx.stroke();
    }
    // result dot
    const cx = 128;
    const cy = y + rowH / 2;
    ctx.fillStyle = l.result === 'W' ? C.win : l.result === 'L' ? C.loss : l.result === 'V' ? C.muted : C.line;
    ctx.beginPath();
    ctx.arc(cx, cy, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = C.bg;
    ctx.lineWidth = 6;
    ctx.beginPath();
    if (l.result === 'W') {
      ctx.moveTo(cx - 10, cy);
      ctx.lineTo(cx - 3, cy + 8);
      ctx.lineTo(cx + 11, cy - 8);
    } else if (l.result === 'L') {
      ctx.moveTo(cx - 8, cy - 8);
      ctx.lineTo(cx + 8, cy + 8);
      ctx.moveTo(cx + 8, cy - 8);
      ctx.lineTo(cx - 8, cy + 8);
    }
    ctx.stroke();
    // text
    ctx.font = font(700, 46);
    const oddsW = ctx.measureText(l.odds).width;
    ctx.fillStyle = C.ink;
    ctx.textAlign = 'right';
    ctx.fillText(l.odds, W - 100, y + 82);
    ctx.textAlign = 'left';
    ctx.fillText(fit(ctx, l.label, W - 300 - oddsW), 176, y + 62);
    ctx.font = font(500, 34);
    ctx.fillStyle = l.color;
    ctx.beginPath();
    ctx.arc(184, y + 98, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.muted;
    ctx.fillText(fit(ctx, l.match + (l.score ? `  ${l.score}` : ''), W - 320 - oddsW), 204, y + 110);
  });
  if (s.legs.length > MAX_LEGS) {
    ctx.font = font(600, 36);
    ctx.fillStyle = C.muted;
    ctx.fillText(`+ ${s.legs.length - MAX_LEGS} more`, 176, top + 10 + legs.length * rowH + 50);
  }

  // stake, odds, return
  const y = top + boxH + 50;
  const cols: [string, string, string?][] = [
    [...s.stake],
    [...s.odds],
    [...s.ret, s.outcome === 'won' ? C.win : s.outcome === 'lost' ? C.loss : undefined],
  ];
  const cw = (W - 120 - 40) / 3;
  cols.forEach(([k, v, col], i) => {
    const x = 60 + i * (cw + 20);
    const hl = i === 2 && s.outcome !== 'lost';
    ctx.fillStyle = hl ? C.chalk : C.panel;
    round(ctx, x, y, cw, 170, 30);
    ctx.fill();
    if (!hl) {
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.font = font(500, 32);
    ctx.fillStyle = hl ? C.chalkInk : C.muted;
    ctx.fillText(k, x + 30, y + 58);
    let px = 56;
    do ctx.font = font(800, px);
    while (ctx.measureText(v).width > cw - 50 && (px -= 2) > 30);
    ctx.fillStyle = hl ? C.chalkInk : col ?? C.ink;
    ctx.fillText(fit(ctx, v, cw - 50), x + 30, y + 132);
  });

  // footer
  ctx.textAlign = 'center';
  ctx.font = font(600, 36);
  ctx.fillStyle = C.muted;
  ctx.fillText(s.footer, W / 2, HGT - 200);
  ctx.font = font(800, 56);
  ctx.fillStyle = C.chalk;
  ctx.fillText(s.site, W / 2, HGT - 120);

  return new Promise((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error('canvas'))), 'image/png'));
}

/** Shares the picture, or downloads it. Returns 'shared', 'downloaded' or 'cancelled'. */
export async function shareSlip(bet: Bet, text: ShareText, caption: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = await drawSlip(text);
  const file = new File([blob], `pitchwise-${bet.id.slice(0, 8)}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: caption });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return 'downloaded';
}

export const legColor = (league: Bet['legs'][number]['league']) => LEAGUE[league].color;
