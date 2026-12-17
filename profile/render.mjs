// Render the profile cards (light + dark SVGs) and README.md.
// Everything is drawn from squares, like the GitHub contribution graph.
// Cards are loaded as images on GitHub: no JS, CSS keyframes only.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as icons from "simple-icons";
import subsetFont from "subset-font";
import { glyph } from "./pixelfont.mjs";

const require = createRequire(import.meta.url);
const root = new URL("./", import.meta.url);
const repoRoot = new URL("../", root);
const config = JSON.parse(await readFile(new URL("config.json", root), "utf8"));
const dataFile = new URL("data/github.json", root);
const real = existsSync(dataFile);
const data = real ? JSON.parse(await readFile(dataFile, "utf8")) : sampleData();

// ---------- Theme ----------
const THEMES = {
  dark: {
    card: "#0B130E", border: "#1D3325", text: "#E9F7EC", muted: "#8FAE98",
    sq: ["#161B22", "#0E4429", "#006D32", "#26A641", "#39D353"],
    photo: ["#111A14", "#0E3A22", "#11552F", "#1A7A3F", "#26A641", "#39D353", "#7EF29A"],
    glow: "#7EF29A", accent: "#39D353", chipText: "#06140B",
    langs: ["#39D353", "#1F8F3F", "#8BE9A8", "#0E5A2E", "#C8F7D4", "#4F7A5C", "#2A3B30"],
  },
  light: {
    card: "#F7FCF8", border: "#D2E8D8", text: "#0C2415", muted: "#55705E",
    sq: ["#EBEDF0", "#9BE9A8", "#40C463", "#30A14E", "#216E39"],
    photo: ["#EEF2EF", "#C9EFD2", "#9BE9A8", "#5FCF7C", "#30A14E", "#216E39", "#0F4D26"],
    glow: "#0F4D26", accent: "#1F883D", chipText: "#FFFFFF",
    langs: ["#216E39", "#40C463", "#0F4D26", "#9BE9A8", "#30A14E", "#7A9B85", "#C5D6CA"],
  },
};
const FULL = 1280;
const HALF = 630;
const CYCLE = 12; // seconds per build -> hold -> clear loop
const MONO_W = 0.6; // JetBrains Mono advance width, in em

// ---------- Helpers ----------
const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => Number(n).toLocaleString("en-US");
const short = (s) => createHash("sha1").update(s).digest("hex").slice(0, 7);
function seeded(seed) {
  let a = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function wrap(text, width, size) {
  const max = Math.max(6, Math.floor(width / (size * MONO_W)));
  const lines = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (next.length > max && cur) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
const textW = (s, size) => s.length * size * MONO_W;

// Animation classes. Each element gets a delay bucket; the loop is identical
// for every element, so the build ripples across the card.
class Anim {
  constructor() {
    this.used = new Set();
  }
  cls(kind, delay) {
    const d = Math.round(Math.max(0, delay) * 50); // 20 ms buckets
    this.used.add(d);
    return `${kind} d${d}`;
  }
  css() {
    return [...this.used].map((d) => `.d${d}{animation-delay:${(d / 50).toFixed(2)}s}`).join("");
  }
}

// ---------- Fonts (JetBrains Mono, subset per card) ----------
const fontFiles = {
  400: await readFile(require.resolve("@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2")),
  700: await readFile(require.resolve("@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2")),
};
async function fontFace(chars) {
  const text = [...new Set(chars + " 0123456789")].join("");
  let css = "";
  for (const weight of [400, 700]) {
    const buf = await subsetFont(fontFiles[weight], text, { targetFormat: "woff2" });
    css += `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${buf.toString("base64")}) format("woff2")}`;
  }
  return css;
}

async function card({ w, h, theme, body, anim, title, sample = false }) {
  const t = THEMES[theme];
  const label = sample
    ? `<rect x="${w - 150}" y="20" width="126" height="26" rx="6" fill="${t.sq[1]}"/><text x="${w - 87}" y="38" text-anchor="middle" font-size="13" fill="${t.text}">Sample data</text>`
    : "";
  const inner = body + label;
  const chars = inner.replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "&<>\"");
  const css = `
${await fontFace(chars)}
text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;fill:${t.text}}
.m{fill:${t.muted}}
.a{animation:pop ${CYCLE}s cubic-bezier(.2,.9,.3,1.3) infinite both;transform-box:fill-box;transform-origin:center}
.t{animation:fade ${CYCLE}s ease infinite both}
.f{animation:flip ${CYCLE}s cubic-bezier(.2,.9,.3,1.2) infinite both;transform-box:fill-box;transform-origin:center}
.dr{animation:drop ${CYCLE}s cubic-bezier(.2,.9,.3,1.2) infinite both}
.ln{stroke-dasharray:1000;animation:draw ${CYCLE}s ease-out infinite both}
.sw{animation:sweep ${CYCLE}s ease-in-out infinite both}
@keyframes pop{0%{opacity:0;transform:scale(.2)}5%,84%{opacity:1;transform:scale(1)}90%,100%{opacity:0;transform:scale(.2)}}
@keyframes fade{0%{opacity:0}5%,84%{opacity:1}90%,100%{opacity:0}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}6%,84%{opacity:1;transform:scaleX(1)}90%,100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-60px)}6%,84%{opacity:1;transform:none}90%,100%{opacity:0;transform:translateY(-60px)}}
@keyframes draw{0%{stroke-dashoffset:1000}25%,84%{stroke-dashoffset:0}92%,100%{stroke-dashoffset:1000}}
@keyframes sweep{0%,28%{transform:translateX(-420px);opacity:0}32%{opacity:.9}48%{transform:translateX(900px);opacity:0}100%{transform:translateX(900px);opacity:0}}
${anim.css()}
@media (prefers-reduced-motion:reduce){.a,.t,.f,.dr,.ln{animation:none!important}.sw{display:none}}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img"><title>${esc(title)}</title><style>${css}</style><rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>${inner}</svg>`;
}

const heading = (x, y, text, anim, delay = 0) =>
  `<text x="${x}" y="${y}" font-size="15" class="m ${anim.cls("t", delay)}">${esc(text)}</text>`;

// ---------- Cards ----------
async function header(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  let body = "";
  // Photo: 40x40 squares from the avatar's brightness.
  const N = 40;
  const cell = 9;
  const px = 44;
  const py = 30;
  const levels = await photoLevels(N);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const lv = theme === "light" ? 6 - levels[r * N + c] : levels[r * N + c];
      const delay = (r + c) * 0.025;
      body += `<rect x="${px + c * cell}" y="${py + r * cell}" width="${cell - 1.5}" height="${cell - 1.5}" rx="1.6" fill="${t.photo[lv]}"${lv ? ` class="${anim.cls("a", delay)}"` : ""}/>`;
    }
  // Name on a contribution-graph background.
  const name = config.headerName.toUpperCase().slice(0, 8);
  const cols = name.length * 6 - 1 + 4;
  const rows = 11;
  const s = 15;
  const nx = 470;
  const ny = 58;
  const rnd = seeded(config.username);
  const lit = new Set();
  [...name].forEach((ch, i) => {
    glyph(ch).forEach((row, gy) =>
      [...row].forEach((v, gx) => {
        if (v === "#") lit.add(`${2 + i * 6 + gx},${2 + gy}`);
      }),
    );
  });
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = nx + c * s;
      const y = ny + r * s;
      const roll = rnd();
      const lv = roll < 0.7 ? 0 : roll < 0.95 ? 1 : 2;
      body += `<rect x="${x}" y="${y}" width="${s - 3}" height="${s - 3}" rx="2.5" fill="${t.sq[lv]}" class="${anim.cls("a", c * 0.02 + r * 0.01)}"/>`;
      if (lit.has(`${c},${r}`))
        body += `<rect x="${x}" y="${y}" width="${s - 3}" height="${s - 3}" rx="2.5" fill="${t.sq[4]}" class="${anim.cls("a", 1.3 + c * 0.035)}"/>`;
    }
  // Soft light sweeping across the name.
  body += `<defs><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="${t.glow}" stop-opacity="0"/><stop offset=".5" stop-color="${t.glow}" stop-opacity=".35"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/></linearGradient><clipPath id="nc"><rect x="${nx}" y="${ny}" width="${cols * s}" height="${rows * s}"/></clipPath></defs>`;
  body += `<g clip-path="url(#nc)"><rect x="${nx}" y="${ny - 10}" width="180" height="${rows * s + 20}" fill="url(#sw)" class="sw" style="animation-delay:1.6s"/></g>`;
  const ty = ny + rows * s + 52;
  body += `<text x="${nx}" y="${ty}" font-size="30" font-weight="700" class="${anim.cls("t", 2.2)}">${esc(config.fullName)}</text>`;
  body += `<text x="${nx}" y="${ty + 38}" font-size="19" class="m ${anim.cls("t", 2.4)}">${esc(config.role)}</text>`;
  body += `<rect x="${nx}" y="${ty + 62}" width="12" height="12" rx="2.5" fill="${t.accent}" class="${anim.cls("a", 2.6)}"/>`;
  body += `<text x="${nx + 22}" y="${ty + 73}" font-size="17" class="m ${anim.cls("t", 2.6)}">${esc(config.location)}  ·  ${esc(config.portfolio.replace(/^https?:\/\//, ""))}</text>`;
  return card({ w: FULL, h: 420, theme, body, anim, title: `${config.fullName} — ${config.role}` });
}

async function photoLevels(n) {
  const file = ["avatar.jpg", "avatar.png", "avatar.webp"].map((f) => new URL(f, root)).find((u) => existsSync(u));
  if (!file) return new Array(n * n).fill(0);
  const { data: px } = await sharp(file.pathname)
    .resize(n, n, { fit: "cover", position: "attention" })
    .greyscale()
    .normalise()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const vals = [...px];
  const sorted = [...vals].sort((a, b) => a - b);
  const lo = sorted[Math.floor(vals.length * 0.08)];
  const hi = sorted[Math.floor(vals.length * 0.97)];
  return vals.map((v) => Math.max(0, Math.min(6, Math.round(((v - lo) / Math.max(1, hi - lo)) * 6))));
}

async function about(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  const items = config.about;
  const lh = 50;
  const top = 92;
  const h = top + items.length * lh + 26;
  let body = heading(40, 48, "$ git log --graph --oneline", anim);
  const gx = 62;
  body += `<path d="M${gx} ${top - 6} V${top + (items.length - 1) * lh}" stroke="${t.sq[2]}" stroke-width="4" stroke-linecap="round" fill="none" pathLength="1000" class="ln" style="animation-delay:.2s"/>`;
  items.forEach((item, i) => {
    const y = top + i * lh;
    const d = 0.3 + i * 0.35;
    const head = i === 0;
    body += `<rect x="${gx - 9}" y="${y - 9}" width="18" height="18" rx="4" fill="${head ? t.sq[4] : t.sq[3]}" class="${anim.cls("a", d)}"/>`;
    let x = gx + 34;
    const hash = short(item.message);
    body += `<text x="${x}" y="${y + 6}" font-size="18" class="${anim.cls("t", d + 0.05)}"><tspan fill="${t.accent}">${hash}</tspan>`;
    x += textW(hash, 18) + 14;
    let line = "";
    if (head) line += `<tspan font-weight="700" fill="${t.glow}"> (HEAD -&gt; main)</tspan>`;
    body += `${line}<tspan> ${esc(item.message)}</tspan></text>`;
    body += `<text x="${FULL - 44}" y="${y + 6}" font-size="16" text-anchor="end" class="m ${anim.cls("t", d + 0.1)}">${esc(item.date)}</text>`;
  });
  return card({ w: FULL, h, theme, body, anim, title: `About ${config.fullName}` });
}

function iconFor(name) {
  const slug = {
    "React Native": "siReact", React: "siReact", Expo: "siExpo", "Next.js": "siNextdotjs",
    TypeScript: "siTypescript", JavaScript: "siJavascript", "Tailwind CSS": "siTailwindcss",
    "Node.js": "siNodedotjs", Python: "siPython", FastAPI: "siFastapi", Supabase: "siSupabase",
    Appwrite: "siAppwrite", Firebase: "siFirebase", PostgreSQL: "siPostgresql", n8n: "siN8n",
    Vercel: "siVercel", fiverr: "siFiverr", gmail: "siGmail", linkedin: "siLinkedin",
  }[name];
  return slug && icons[slug] ? icons[slug].path : null;
}
// Simple line icons for anything simple-icons lacks.
const LINE_ICONS = {
  globe: `<circle cx="12" cy="12" r="9.5" fill="none" stroke-width="2"/><path d="M2.5 12h19M12 2.5c3 3.2 3 15.8 0 19M12 2.5c-3 3.2-3 15.8 0 19" fill="none" stroke-width="2"/>`,
  linkedin: `<rect x="2.5" y="2.5" width="19" height="19" rx="4" fill="none" stroke-width="2"/><path d="M7.5 10v7M7.5 7v.01M11.5 17v-7M11.5 13c0-2 1.2-3 2.7-3s2.3 1 2.3 3v4" fill="none" stroke-width="2" stroke-linecap="round"/>`,
  box: `<rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke-width="2"/>`,
};
function drawIcon(name, x, y, size, color, lineKey = "box") {
  const path = iconFor(name);
  const s = size / 24;
  if (path) return `<path d="${path}" fill="${color}" transform="translate(${x} ${y}) scale(${s})"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s})" stroke="${color}">${LINE_ICONS[lineKey] ?? LINE_ICONS.box}</g>`;
}

async function stack(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  const per = 8;
  const gap = 14;
  const tw = (FULL - 80 - gap * (per - 1)) / per;
  const th = 118;
  const rows = Math.ceil(config.stack.length / per);
  const top = 72;
  let body = heading(40, 48, "~/stack", anim);
  config.stack.forEach((name, i) => {
    const x = 40 + (i % per) * (tw + gap);
    const y = top + Math.floor(i / per) * (th + gap);
    const d = 0.15 + i * 0.12;
    body += `<g class="${anim.cls("f", d)}"><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="12" fill="${t.sq[0]}" stroke="${t.border}"/>`;
    body += drawIcon(name, x + tw / 2 - 18, y + 24, 36, t.accent);
    const size = name.length > 11 ? 13 : 15;
    body += `<text x="${x + tw / 2}" y="${y + 92}" font-size="${size}" text-anchor="middle">${esc(name)}</text></g>`;
  });
  const h = top + rows * th + (rows - 1) * gap + 34;
  return card({ w: FULL, h, theme, body, anim, title: `Tech stack: ${config.stack.join(", ")}` });
}

async function stats(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  const items = [
    ["commits", data.commits], ["PRs", data.pullRequests], ["issues", data.issues],
    ["stars", data.stars], ["repos", data.repos],
  ];
  const h = 380;
  const base = 318;
  const bw = 58;
  const bh = 16;
  const colW = (HALF - 60) / items.length;
  let body = heading(32, 46, "~/stats", anim);
  items.forEach(([label, value], i) => {
    const cx = 30 + colW * i + colW / 2;
    const blocks = Math.max(1, Math.round(Math.log10(value + 1) * 4));
    for (let b = 0; b < blocks; b++) {
      const lv = Math.min(4, 1 + Math.floor((b / Math.max(1, blocks - 1)) * 3.99));
      body += `<rect x="${cx - bw / 2}" y="${base - (b + 1) * (bh + 3)}" width="${bw}" height="${bh}" rx="3" fill="${t.sq[lv]}" class="${anim.cls("dr", 0.2 + i * 0.25 + b * 0.07)}"/>`;
    }
    const topY = base - blocks * (bh + 3) - 14;
    body += `<text x="${cx}" y="${topY}" font-size="20" font-weight="700" text-anchor="middle" class="${anim.cls("t", 0.4 + i * 0.25 + blocks * 0.07)}">${fmt(value)}</text>`;
    body += `<text x="${cx}" y="${base + 30}" font-size="14" text-anchor="middle" class="m">${label}</text>`;
  });
  body += `<text x="${HALF - 32}" y="46" font-size="12" text-anchor="end" class="m">log scale</text>`;
  return card({ w: HALF, h, theme, body, anim, sample: !real, title: `GitHub stats: ${items.map(([l, v]) => `${fmt(v)} ${l}`).join(", ")}` });
}

function languageShares() {
  const hide = new Set(config.hideLanguages ?? []);
  const entries = Object.entries(data.languages)
    .filter(([n]) => !hide.has(n))
    .map(([name, v]) => ({ name, size: v.size }))
    .sort((a, b) => b.size - a.size);
  const total = entries.reduce((s, e) => s + e.size, 0) || 1;
  const top = entries.slice(0, 6);
  const rest = entries.slice(6).reduce((s, e) => s + e.size, 0);
  if (rest) top.push({ name: "Other", size: rest });
  // Largest-remainder rounding to exactly 100 squares.
  const raw = top.map((e) => ({ ...e, exact: (e.size / total) * 100 }));
  raw.forEach((e) => (e.n = Math.floor(e.exact)));
  let left = 100 - raw.reduce((s, e) => s + e.n, 0);
  [...raw].sort((a, b) => (b.exact % 1) - (a.exact % 1)).forEach((e) => {
    if (left > 0) {
      e.n++;
      left--;
    }
  });
  return raw;
}

async function languages(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  const shares = languageShares();
  let body = heading(32, 46, "~/languages", anim);
  const cell = 26;
  const gx = 32;
  const gy = 70;
  let k = 0;
  shares.forEach((s, si) => {
    for (let i = 0; i < s.n; i++, k++) {
      const r = Math.floor(k / 10);
      const c = k % 10;
      body += `<rect x="${gx + c * cell}" y="${gy + r * cell}" width="${cell - 4}" height="${cell - 4}" rx="4" fill="${t.langs[si]}" class="${anim.cls("a", 0.2 + k * 0.025)}"/>`;
    }
  });
  const lx = gx + 10 * cell + 30;
  shares.forEach((s, i) => {
    const y = gy + 12 + i * 34;
    body += `<rect x="${lx}" y="${y - 13}" width="16" height="16" rx="3.5" fill="${t.langs[i]}" class="${anim.cls("a", 0.3 + i * 0.12)}"/>`;
    body += `<text x="${lx + 26}" y="${y}" font-size="16" class="${anim.cls("t", 0.35 + i * 0.12)}">${esc(s.name)}</text>`;
    body += `<text x="${HALF - 32}" y="${y}" font-size="16" text-anchor="end" class="m ${anim.cls("t", 0.4 + i * 0.12)}">${s.n}%</text>`;
  });
  body += `<text x="${gx}" y="${gy + 10 * cell + 24}" font-size="12" class="m">1 square = 1% of code${config.hideLanguages?.length ? ` · excl. ${config.hideLanguages.join(", ")}` : ""}</text>`;
  return card({ w: HALF, h: 380, theme, body, anim, sample: !real, title: `Languages: ${shares.map((s) => `${s.name} ${s.n}%`).join(", ")}` });
}

function streaks(days) {
  let best = { len: 0, start: null, end: null };
  let cur = { len: 0, start: null };
  for (const d of days) {
    if (d.count > 0) {
      cur = cur.len ? { len: cur.len + 1, start: cur.start } : { len: 1, start: d.date };
      if (cur.len > best.len) best = { len: cur.len, start: cur.start, end: d.date };
    } else cur = { len: 0, start: null };
  }
  return best;
}
const pretty = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

async function streak(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  const days = data.days;
  const total = days.reduce((s, d) => s + d.count, 0);
  const best = streaks(days);
  // Last 53 weeks, aligned to Sunday like GitHub.
  const last = new Date(`${days.at(-1).date}T00:00:00Z`);
  const start = new Date(last);
  start.setUTCDate(start.getUTCDate() - 52 * 7 - last.getUTCDay());
  const byDate = new Map(days.map((d) => [d.date, d.count]));
  const year = [];
  for (let d = new Date(start); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    year.push({ date: iso, count: byDate.get(iso) ?? 0 });
  }
  const yearTotal = year.reduce((s, d) => s + d.count, 0);
  const yearBest = streaks(year);
  const max = Math.max(1, ...year.map((d) => d.count));
  const level = (c) => (c === 0 ? 0 : Math.min(4, 1 + Math.floor((c / max) * 3.99)));
  const cell = 16.5;
  const gx = 40;
  const gy = 74;
  let body = heading(40, 48, `~/contributions · last 12 months: ${fmt(yearTotal)}`, anim);
  const inBest = (iso) => yearBest.len > 1 && iso >= yearBest.start && iso <= yearBest.end;
  year.forEach((d, i) => {
    const col = Math.floor(i / 7);
    const row = i % 7;
    const x = gx + col * cell;
    const y = gy + row * cell;
    body += `<rect x="${x}" y="${y}" width="${cell - 3.5}" height="${cell - 3.5}" rx="2.5" fill="${t.sq[level(d.count)]}" class="${anim.cls("a", col * 0.035)}"/>`;
  });
  if (yearBest.len > 1) {
    let k = 0;
    year.forEach((d, i) => {
      if (!inBest(d.date)) return;
      const x = gx + Math.floor(i / 7) * cell;
      const y = gy + (i % 7) * cell;
      body += `<rect x="${x - 1.5}" y="${y - 1.5}" width="${cell - 0.5}" height="${cell - 0.5}" rx="3.5" fill="none" stroke="${t.glow}" stroke-width="2.5" class="${anim.cls("a", 2.2 + k++ * 0.18)}"/>`;
    });
  }
  const gw = 53 * cell;
  const legendY = gy + 7 * cell + 26;
  body += `<text x="${gx}" y="${legendY}" font-size="13" class="m">${yearBest.len > 1 ? `outlined: longest run in this period, ${yearBest.len} days` : ""}</text>`;
  body += `<text x="${gx + gw - 3}" y="${legendY}" font-size="13" text-anchor="end" class="m">less</text>`;
  // Side panel: all-time numbers.
  const sx = gx + gw + 40;
  const panel = [
    ["total contributions", fmt(total), days.find((d) => d.count > 0) ? `since ${pretty(days.find((d) => d.count > 0).date)}` : ""],
    ["longest streak", `${best.len} days`, best.start ? `${pretty(best.start)} – ${pretty(best.end)}` : ""],
  ];
  panel.forEach(([label, value, sub], i) => {
    const y = gy + 18 + i * 92;
    const d = 0.8 + i * 0.3;
    body += `<text x="${sx}" y="${y}" font-size="13" class="m ${anim.cls("t", d)}">${label}</text>`;
    body += `<text x="${sx}" y="${y + 36}" font-size="32" font-weight="700" fill="${t.accent}" class="${anim.cls("t", d + 0.1)}">${value}</text>`;
    body += `<text x="${sx}" y="${y + 60}" font-size="12" class="m ${anim.cls("t", d + 0.2)}">${sub}</text>`;
  });
  return card({ w: FULL, h: 262, theme, body, anim, sample: !real, title: `${fmt(total)} contributions; longest streak ${best.len} days` });
}

async function sectionTitle(theme, title, sub) {
  const t = THEMES[theme];
  const anim = new Anim();
  let body = "";
  for (let i = 0; i < 4; i++)
    body += `<rect x="${36 + i * 16}" y="34" width="12" height="12" rx="2.5" fill="${t.sq[1 + i]}" class="${anim.cls("a", i * 0.1)}"/>`;
  body += `<text x="${110}" y="47" font-size="22" font-weight="700" class="${anim.cls("t", 0.3)}">${esc(title)}</text>`;
  body += `<text x="${FULL - 40}" y="47" font-size="15" text-anchor="end" class="m ${anim.cls("t", 0.45)}">${esc(sub)}</text>`;
  return card({ w: FULL, h: 80, theme, body, anim, title });
}

async function project(theme, p, i) {
  const t = THEMES[theme];
  const anim = new Anim();
  let body = "";
  body += `<rect x="28" y="30" width="14" height="14" rx="3" fill="${t.sq[4]}" class="${anim.cls("a", 0.1)}"/>`;
  body += `<text x="52" y="43" font-size="21" font-weight="700" class="${anim.cls("t", 0.15)}">${esc(p.name)}</text>`;
  body += `<text x="${HALF - 28}" y="43" font-size="18" text-anchor="end" fill="${t.accent}" class="${anim.cls("t", 0.2)}">↗</text>`;
  wrap(p.description, HALF - 56, 15).slice(0, 3).forEach((line, li) => {
    body += `<text x="28" y="${80 + li * 23}" font-size="15" class="m ${anim.cls("t", 0.25 + li * 0.08)}">${esc(line)}</text>`;
  });
  const y = 172;
  body += `<rect x="28" y="${y - 11}" width="12" height="12" rx="6" fill="${t.accent}"/>`;
  body += `<text x="48" y="${y}" font-size="14">${esc(p.language)}</text>`;
  let x = 48 + textW(p.language, 14) + 26;
  p.tags.forEach((tag, ti) => {
    const w = textW(tag, 12.5) + 20;
    body += `<g class="${anim.cls("a", 0.5 + ti * 0.1)}"><rect x="${x}" y="${y - 17}" width="${w}" height="24" rx="5" fill="${t.sq[0]}" stroke="${t.border}"/><text x="${x + 10}" y="${y}" font-size="12.5" class="m">${esc(tag)}</text></g>`;
    x += w + 8;
  });
  return card({ w: HALF, h: 200, theme, body, anim, title: `${p.name}: ${p.description}` });
}

async function reviews(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  const R = config.reviews;
  let body = "";
  // Rating made of five lit squares.
  for (let i = 0; i < 5; i++)
    body += `<rect x="${40 + i * 22}" y="30" width="17" height="17" rx="3.5" fill="${t.sq[4]}" class="${anim.cls("a", i * 0.12)}"/>`;
  body += `<text x="${160}" y="45" font-size="18" font-weight="700" class="${anim.cls("t", 0.6)}">${R.rating} on Fiverr</text>`;
  body += `<text x="${FULL - 40}" y="45" font-size="14" text-anchor="end" class="m ${anim.cls("t", 0.7)}">clients in the US, UK and Nigeria · recommendations on LinkedIn</text>`;
  // Featured repeat client (left column).
  const lw = 560;
  const fy = 78;
  let y = fy + 34;
  let inner = `<rect x="40" y="${fy}" width="${lw}" height="ROWH" rx="14" fill="${t.sq[0]}" stroke="${t.border}"/>`;
  inner += `<text x="64" y="${y}" font-size="17" font-weight="700">${esc(R.repeat.name)}</text><text x="${64 + textW(R.repeat.name, 17) + 12}" y="${y}" font-size="13" class="m">${esc(R.repeat.country)}</text>`;
  const chip = `repeat client · ${R.repeat.orders} orders`;
  const cw = textW(chip, 12.5) + 22;
  inner += `<rect x="${40 + lw - 24 - cw}" y="${y - 17}" width="${cw}" height="25" rx="6" fill="${t.accent}"/><text x="${40 + lw - 24 - cw / 2}" y="${y}" font-size="12.5" font-weight="700" text-anchor="middle" fill="${t.chipText}">${esc(chip)}</text>`;
  y += 22;
  for (const q of R.repeat.quotes) {
    const lines = wrap(`“${q}”`, lw - 70, 15.5);
    inner += `<rect x="64" y="${y + 6}" width="3" height="${lines.length * 23 + 4}" rx="1.5" fill="${t.accent}"/>`;
    lines.forEach((l, li) => (inner += `<text x="80" y="${y + 24 + li * 23}" font-size="15.5">${esc(l)}</text>`));
    y += lines.length * 23 + 20;
  }
  const leftH = y - fy + 6;
  // Short reviews (right column).
  const rx = 40 + lw + 20;
  const rw = FULL - 40 - rx;
  let ry = fy;
  let right = "";
  R.others.forEach((r, i) => {
    const lines = wrap(`“${r.quote}”`, rw - 48, 16);
    const hgt = 40 + lines.length * 24 + 12;
    let g = `<rect x="${rx}" y="${ry}" width="${rw}" height="${hgt}" rx="14" fill="${t.sq[0]}" stroke="${t.border}"/>`;
    lines.forEach((l, li) => (g += `<text x="${rx + 24}" y="${ry + 32 + li * 24}" font-size="16">${esc(l)}</text>`));
    g += `<text x="${rx + 24}" y="${ry + 32 + lines.length * 24 + 6}" font-size="13" class="m">${esc(r.name)} · ${esc(r.country)}</text>`;
    right += `<g class="${anim.cls("t", 0.9 + i * 0.2)}">${g}</g>`;
    ry += hgt + 12;
  });
  const rowH = Math.max(leftH, ry - fy - 12);
  inner = inner.replace("ROWH", rowH);
  body += `<g class="${anim.cls("t", 0.75)}">${inner}</g>${right}`;
  // LinkedIn recommendations (bottom row).
  let by = fy + rowH + 20;
  const bw = (FULL - 80 - 20) / 2;
  let bh = 0;
  const blocks = R.linkedin.map((r) => ({ r, lines: wrap(`“${r.quote}”`, bw - 48, 15) }));
  bh = Math.max(...blocks.map((b) => 72 + b.lines.length * 22));
  blocks.forEach(({ r, lines }, i) => {
    const x = 40 + i * (bw + 20);
    let g = `<rect x="${x}" y="${by}" width="${bw}" height="${bh}" rx="14" fill="${t.sq[0]}" stroke="${t.border}"/>`;
    g += drawIcon("linkedin", x + 22, by + 18, 18, t.accent, "linkedin");
    g += `<text x="${x + 50}" y="${by + 33}" font-size="15" font-weight="700">${esc(r.name)}</text>`;
    g += `<text x="${x + bw - 22}" y="${by + 33}" font-size="12" text-anchor="end" class="m">${esc(r.role)}</text>`;
    lines.forEach((l, li) => (g += `<text x="${x + 24}" y="${by + 64 + li * 22}" font-size="15">${esc(l)}</text>`));
    body += `<g class="${anim.cls("t", 1.6 + i * 0.25)}">${g}</g>`;
  });
  const h = by + bh + 32;
  return card({ w: FULL, h, theme, body, anim, title: `Client reviews: rated ${R.rating} on Fiverr, plus LinkedIn recommendations` });
}

async function link(theme, l, i) {
  const t = THEMES[theme];
  const anim = new Anim();
  const w = 300;
  let body = drawIcon(l.icon, 28, 27, 30, t.accent, l.icon);
  body = `<g class="${anim.cls("a", 0.1 + i * 0.1)}">${body}</g>`;
  body += `<text x="74" y="50" font-size="20" font-weight="700" class="${anim.cls("t", 0.2 + i * 0.1)}">${esc(l.label)}</text>`;
  body += `<text x="${w - 26}" y="50" font-size="18" text-anchor="end" fill="${t.accent}">↗</text>`;
  return card({ w, h: 84, theme, body, anim, title: l.label });
}

async function footer(theme) {
  const t = THEMES[theme];
  const anim = new Anim();
  let body = `<text x="40" y="54" font-size="18" class="${anim.cls("t", 0.1)}"><tspan fill="${t.accent}">$</tspan> git push origin main</text>`;
  const n = 48;
  const s = (FULL - 80) / n;
  for (let i = 0; i < n; i++)
    body += `<rect x="${40 + i * s}" y="78" width="${s - 4}" height="${s - 4}" rx="3" fill="${t.sq[1 + Math.min(3, Math.floor((i / n) * 4))]}" class="${anim.cls("a", 0.5 + i * 0.045)}"/>`;
  body += `<text x="40" y="${78 + s + 36}" font-size="16" class="m ${anim.cls("t", 0.5 + n * 0.045)}">Everything up-to-date · thanks for visiting ✓</text>`;
  return card({ w: FULL, h: 160, theme, body, anim, title: "git push origin main — Everything up-to-date" });
}

function sampleData() {
  const rnd = seeded("sample");
  const days = [];
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 400);
  for (let i = 0; i < 400; i++, d.setUTCDate(d.getUTCDate() + 1))
    days.push({ date: d.toISOString().slice(0, 10), count: rnd() < 0.6 ? 0 : Math.floor(rnd() * 6) });
  return {
    commits: 120, pullRequests: 8, issues: 3, stars: 10, repos: 12,
    languages: { JavaScript: { size: 50 }, TypeScript: { size: 30 }, Python: { size: 20 } },
    days,
  };
}

// ---------- Build ----------
const outDir = new URL("cards/", root);
await mkdir(outDir, { recursive: true });
const jobs = {
  header, about, stack, stats, languages, streak, reviews, footer,
  "projects-title": (th) => sectionTitle(th, "Featured work", "click a card to read the case study"),
  "reviews-title": (th) => sectionTitle(th, "What clients say", "word for word from Fiverr and LinkedIn"),
};
config.projects.forEach((p, i) => (jobs[`project-${i + 1}`] = (th) => project(th, p, i)));
config.links.forEach((l, i) => (jobs[`link-${l.label.toLowerCase()}`] = (th) => link(th, l, i)));
for (const [name, fn] of Object.entries(jobs))
  for (const theme of ["dark", "light"]) await writeFile(new URL(`${name}-${theme}.svg`, outDir), await fn(theme));

// ---------- README ----------
const pic = (name, alt, width, href) => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg" /><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}" /></picture>`;
  return href ? `<a href="${esc(href)}">${img}</a>` : img;
};
const shares = languageShares();
const total = data.days.reduce((s, d) => s + d.count, 0);
const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->
<p align="center">${pic("header", `${config.fullName} — ${config.role}, ${config.location}`, "100%", config.portfolio)}</p>

<p align="center">${pic("about", config.about.map((a) => `${a.message} (${a.date})`).join("; "), "100%")}</p>

<p align="center">${pic("stack", `Tech stack: ${config.stack.join(", ")}`, "100%")}</p>

<p align="center">${pic("stats", `${fmt(data.commits)} commits, ${data.pullRequests} pull requests, ${data.issues} issues, ${data.stars} stars, ${data.repos} public repos`, "49%")} ${pic("languages", `Languages: ${shares.map((s) => `${s.name} ${s.n}%`).join(", ")}`, "49%")}</p>

<p align="center">${pic("streak", `${fmt(total)} contributions since ${data.days.find((d) => d.count > 0)?.date ?? ""}`, "100%")}</p>

<p align="center">${pic("projects-title", "Featured work", "100%")}</p>

<p align="center">
${config.projects.map((p, i) => pic(`project-${i + 1}`, `${p.name}: ${p.description}`, "49%", p.url)).join("\n")}
</p>

<p align="center">${pic("reviews-title", "What clients say", "100%")}</p>

<p align="center">${pic("reviews", "Client reviews: rated 5.0 on Fiverr; repeat client with 5+ orders; LinkedIn recommendations. Full text below.", "100%", "https://abdullahdev.engineer/#testimonials")}</p>

<details>
<summary><b>Read the reviews as text</b></summary>
<br />

${[...config.reviews.repeat.quotes.map((q) => `> “${q}”\n> — **${config.reviews.repeat.name}**, ${config.reviews.repeat.country} · Fiverr · repeat client, ${config.reviews.repeat.orders} orders`),
  ...config.reviews.others.map((r) => `> “${r.quote}”\n> — **${r.name}**, ${r.country} · Fiverr`),
  ...config.reviews.linkedin.map((r) => `> “${r.quote}”\n> — **${r.name}**, ${r.role} · LinkedIn`)].join("\n\n")}

</details>

<p align="center">
${config.links.map((l) => pic(`link-${l.label.toLowerCase()}`, l.label, "23%", l.url)).join("\n")}
</p>

<p align="center">${pic("footer", "git push origin main — Everything up-to-date", "100%")}</p>

<p align="center"><sub>Cards redraw daily from my public GitHub data · <a href="https://abdullahdev.engineer/guides/">Free React Native &amp; Expo error guides</a></sub></p>
`;
await writeFile(new URL("README.md", repoRoot), readme);
console.log(`Rendered ${Object.keys(jobs).length * 2} cards from ${real ? `${data.source} data` : "SAMPLE data"}.`);
