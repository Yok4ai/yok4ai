// Generates the README art: a wireframe terrain built from the last 52 weeks
// of GitHub contributions, plus a one line caption. Pure SVG/CSS animation.
// Text is drawn from glyph outlines in glyphs.json (Geist Mono and Geist Pixel
// Line, SIL OFL) because fonts cannot be loaded inside a README image.
//
// Usage: node scripts/generate.mjs [username]

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const FONTS = JSON.parse(readFileSync(new URL("./glyphs.json", import.meta.url), "utf8"));

const USER = process.argv[2] ?? "Yok4ai";
const W = 880;
const H = 320;
const HORIZON = 200;
const WEEKS = 52;

// --- data -------------------------------------------------------------

const res = await fetch(
  `https://github-contributions-api.jogruber.de/v4/${USER}?y=last`
);
if (!res.ok) throw new Error(`contributions API ${res.status}`);
const data = await res.json();

const today = new Date().toISOString().slice(0, 10);
const days = data.contributions
  .filter((d) => d.date <= today)
  .sort((a, b) => (a.date < b.date ? -1 : 1))
  .slice(-WEEKS * 7);

const weeks = [];
for (let i = 0; i < days.length; i += 7) {
  weeks.push(days.slice(i, i + 7).reduce((s, d) => s + d.count, 0));
}
while (weeks.length < WEEKS) weeks.unshift(0);

const total = days.reduce((s, d) => s + d.count, 0);
// GitHub's profile shows a rolling 365-day total; our 364-day draw window
// undercounts it, so display the API's own last-year figure instead
const lastYear = data.total?.lastYear ?? total;
const maxWeek = Math.max(1, ...weeks);

// --- helpers ----------------------------------------------------------

// deterministic PRNG so re-renders only differ when the data does
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => n.toLocaleString("en-US");
const rotate = (arr, n) => [...arr.slice(n), ...arr.slice(0, n)];

// Ridge geometry spans 2×W so a translateX(-W) loop is seamless.
function ridge(values, maxH) {
  const step = W / values.length;
  const pts = [];
  for (let rep = 0; rep < 2; rep++) {
    values.forEach((v, i) => {
      const x = rep * W + i * step;
      const y = HORIZON - maxH * Math.sqrt(v / maxWeek);
      pts.push([r2(x), r2(y)]);
    });
  }
  pts.push([2 * W, pts[0][1]]); // wrap point: x=2W mirrors x=0

  const line = "M" + pts.map(([x, y]) => `${x},${y}`).join(" L");
  const fill = `M0,${HORIZON} L` + pts.map(([x, y]) => `${x},${y}`).join(" L") + ` L${2 * W},${HORIZON} Z`;
  const verts = pts
    .filter(([, y]) => HORIZON - y > 3)
    .map(([x, y]) => `<line x1="${x}" y1="${y}" x2="${x}" y2="${HORIZON}"/>`)
    .join("");
  return { line, fill, verts };
}

const near = ridge(weeks, 115);
const far = ridge(rotate(weeks, 26), 48);

// --- scene pieces -----------------------------------------------------

function stars(palette) {
  const rand = mulberry32(0x59c4a1);
  let out = "";
  for (let i = 0; i < 70; i++) {
    const x = r2(rand() * W);
    const y = r2(10 + rand() * (HORIZON - 60));
    const dx = x - 634;
    const dy = y - 188;
    if (dx * dx + dy * dy < 100 * 100) continue; // keep the sun clear
    if (y < 66 && (x < 200 || x > W - 290)) continue; // and the corner text
    const r = r2(0.5 + rand() * 0.9);
    const dur = r2(2.5 + rand() * 4);
    const delay = r2(-rand() * 6);
    out += `<circle class="star" cx="${x}" cy="${y}" r="${r}" style="animation-duration:${dur}s;animation-delay:${delay}s"/>`;
  }
  return `<g fill="${palette.star}">${out}</g>`;
}

function floorGrid(palette) {
  // verticals converge on the vanishing point
  let verts = "";
  for (let i = -12; i <= 12; i++) {
    verts += `<line x1="${r2(W / 2 + i * 7)}" y1="${HORIZON}" x2="${r2(W / 2 + i * 105)}" y2="${H}"/>`;
  }
  // horizontals stream from the horizon toward the viewer
  let horiz = "";
  const N = 8;
  for (let i = 0; i < N; i++) {
    horiz += `<line class="gh" x1="0" y1="${HORIZON}" x2="${W}" y2="${HORIZON}" style="animation-delay:${r2((-6 * i) / N)}s"/>`;
  }
  return `
  <g stroke="${palette.grid}" stroke-width="1" opacity="${palette.gridOpacity}">${verts}</g>
  <g stroke="${palette.grid}" stroke-width="1.2">${horiz}</g>
  <line x1="0" y1="${HORIZON}" x2="${W}" y2="${HORIZON}" stroke="${palette.gridBright}" stroke-width="1.4" opacity="${palette.horizonOpacity}"/>`;
}

function sun(palette) {
  // banded sun, sitting behind the ridges
  let slits = "";
  for (let k = 0; k < 6; k++) {
    const y = 168 + k * 13;
    slits += `<rect x="520" y="${y}" width="230" height="${3 + k * 1.6}" fill="#000"/>`;
  }
  return `
  <mask id="sunmask">
    <circle cx="634" cy="188" r="74" fill="#fff"/>
    ${slits}
  </mask>
  <circle cx="634" cy="188" r="74" fill="url(#sungrad)" mask="url(#sunmask)" opacity="${palette.sunOpacity}"/>`;
}

// --- type -------------------------------------------------------------

function textWidth(str, font, size, tracking = 0) {
  const f = FONTS[font];
  let w = 0;
  for (const ch of str) w += f.glyphs[ch][0] + tracking * f.upm;
  return ((w - tracking * f.upm) * size) / f.upm;
}

// str as outlines, baseline at (x, y); anchor is "start" or "end"
function text(str, { font, size, x, y, fill, anchor = "start", tracking = 0 }) {
  const f = FONTS[font];
  const s = size / f.upm;
  const x0 = anchor === "end" ? x - textWidth(str, font, size, tracking) : x;
  let adv = 0;
  let out = "";
  for (const ch of str) {
    const [w, d] = f.glyphs[ch];
    if (d) out += `<path transform="translate(${adv})" d="${d}"/>`;
    adv += w + tracking * f.upm;
  }
  return `<g fill="${fill}" transform="translate(${r2(x0)} ${y}) scale(${r2(s * 1000) / 1000} ${-r2(s * 1000) / 1000})">${out}</g>`;
}

// --- svg --------------------------------------------------------------

function render(palette) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Wireframe terrain generated from ${USER}'s GitHub contributions: ${fmt(lastYear)} in the last year">
<title>${fmt(lastYear)} contributions, rendered as terrain</title>
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${palette.skyTop}"/>
    <stop offset="1" stop-color="${palette.skyBottom}"/>
  </linearGradient>
  <linearGradient id="sungrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${palette.sunTop}"/>
    <stop offset="1" stop-color="${palette.sunBottom}"/>
  </linearGradient>
  <linearGradient id="ridgefill" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${palette.ridge}" stop-opacity="0.22"/>
    <stop offset="1" stop-color="${palette.ridge}" stop-opacity="0.02"/>
  </linearGradient>
  <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
    <feGaussianBlur stdDeviation="3.5"/>
  </filter>
  <clipPath id="frame"><rect width="${W}" height="${H}" rx="14"/></clipPath>
</defs>
<style>
  .star { animation: tw 4s ease-in-out infinite; }
  @keyframes tw { 0%,100% { opacity:.15 } 50% { opacity:.9 } }
  .farscroll { animation: scroll 96s linear infinite; }
  .nearscroll { animation: scroll 48s linear infinite; }
  @keyframes scroll { to { transform: translateX(-${W}px) } }
  .gh { animation: gline 6s cubic-bezier(.55,0,1,.45) infinite; opacity: 0; }
  @keyframes gline {
    0% { transform: translateY(0); opacity: 0 }
    12% { opacity: ${palette.ghOpacity} }
    100% { transform: translateY(${H - HORIZON}px); opacity: ${palette.ghOpacityEnd} }
  }
  .shoot { animation: shoot 13s linear infinite; opacity: 0; }
  @keyframes shoot {
    0%, 86% { transform: translate(0,0); opacity: 0 }
    88% { opacity: .8 }
    94%, 100% { transform: translate(-210px,72px); opacity: 0 }
  }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important } }
</style>
<g clip-path="url(#frame)">
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  ${stars(palette)}
  <g class="shoot"><line x1="150" y1="44" x2="196" y2="29" stroke="${palette.star}" stroke-width="1.4" stroke-linecap="round"/></g>
  ${sun(palette)}
  <g class="farscroll" stroke="${palette.farRidge}" fill="none" opacity="${palette.farOpacity}" stroke-width="1">
    <path d="${far.line}"/>
  </g>
  <g class="nearscroll">
    <path d="${near.fill}" fill="url(#ridgefill)" stroke="none"/>
    <path d="${near.line}" fill="none" stroke="${palette.ridge}" stroke-width="2.4" filter="url(#glow)" opacity="${palette.glowOpacity}"/>
    <path d="${near.line}" fill="none" stroke="${palette.ridge}" stroke-width="1.5"/>
    <g stroke="${palette.ridge}" stroke-width="0.6" opacity="0.3">${near.verts}</g>
  </g>
  <rect y="${HORIZON}" width="${W}" height="${H - HORIZON}" fill="${palette.floor}"/>
  ${floorGrid(palette)}
  ${text(USER.toLowerCase(), { font: "pixel", size: 40, x: 26, y: 54, fill: palette.heading, tracking: -0.02 })}
  ${text(`${fmt(lastYear)} contributions in the last year`, { font: "mono", size: 12, x: W - 26, y: 42, fill: palette.text, anchor: "end" })}
  <rect width="${W}" height="${H}" rx="14" fill="none" stroke="${palette.border}" stroke-width="1"/>
</g>
</svg>`;
}

// --- caption ----------------------------------------------------------

const CAPTION = ["building legal ai agents at ", "getpaperless.ai"];

function renderCaption(p) {
  const size = 13;
  const [lead, site] = CAPTION;
  const leadW = textWidth(lead, "mono", size);
  const w = Math.ceil(leadW + textWidth(site, "mono", size)) + 2;
  const h = 20;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${lead}${site}">
${text(lead, { font: "mono", size, x: 1, y: 14, fill: p.text })}
${text(site, { font: "mono", size, x: 1 + leadW, y: 14, fill: p.heading })}
</svg>`;
}

// --- palettes ---------------------------------------------------------

const dark = {
  skyTop: "#040404",
  skyBottom: "#0f0f0f",
  floor: "#070707",
  star: "#e6e6e6",
  grid: "#d4d4d4",
  gridBright: "#ffffff",
  gridOpacity: 0.22,
  ghOpacity: 0.5,
  ghOpacityEnd: 0.28,
  ridge: "#ffffff",
  farRidge: "#9a9a9a",
  farOpacity: 0.35,
  sunTop: "#ffffff",
  sunBottom: "#b9b9b9",
  sunOpacity: 0.85,
  text: "#8f8f8f",
  border: "#262626",
  heading: "#ededed",
  glowOpacity: 0.5,
  horizonOpacity: 0.8,
};

const light = {
  skyTop: "#fcfcfc",
  skyBottom: "#f1f1f1",
  floor: "#f6f6f6",
  star: "#9a9a9a",
  grid: "#111111",
  gridBright: "#444444",
  gridOpacity: 0.12,
  ghOpacity: 0.22,
  ghOpacityEnd: 0.08,
  ridge: "#111111",
  farRidge: "#8a8a8a",
  farOpacity: 0.35,
  sunTop: "#555555",
  sunBottom: "#111111",
  sunOpacity: 0.5,
  text: "#6e6e6e",
  border: "#e4e4e4",
  heading: "#1a1a1a",
  glowOpacity: 0.2,
  horizonOpacity: 0.5,
};

// --- output -----------------------------------------------------------

mkdirSync("assets", { recursive: true });
for (const [mode, p] of [["dark", dark], ["light", light]]) {
  writeFileSync(`assets/contrib-${mode}.svg`, render(p));
  writeFileSync(`assets/caption-${mode}.svg`, renderCaption(p));
}
console.log(`rendered ${fmt(total)} contributions across ${weeks.length} weeks (peak week: ${maxWeek})`);
