import type { LangCode } from "./types";

export interface GradientBackgroundPreset {
  id: string;
  name: Record<LangCode, string>;
  tone: "light" | "dark";
  svgDataUrl: string;
}

export interface SolidBackgroundPreset {
  id: string;
  color: string;
  name: Record<LangCode, string>;
  tone: "light" | "dark";
}

function svgToDataUrl(svg: string): string {
  const compact = svg.replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`;
}

export const GRADIENT_BACKGROUND_PRESETS: GradientBackgroundPreset[] = [
  {
    id: "warm-horizon",
    name: { "zh-CN": "暖阳地平线", "en-US": "Warm Horizon" },
    tone: "light",
    svgDataUrl: svgToDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="wh-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#ffb347"/>
            <stop offset="48%" stop-color="#f3e6db"/>
            <stop offset="100%" stop-color="#d7dff2"/>
          </linearGradient>
          <radialGradient id="wh-sun" cx="18%" cy="18%" r="52%">
            <stop offset="0%" stop-color="#ffbe0b" stop-opacity="1"/>
            <stop offset="45%" stop-color="#ff7b00" stop-opacity="0.92"/>
            <stop offset="100%" stop-color="#ff7b00" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="wh-sky" cx="84%" cy="16%" r="48%">
            <stop offset="0%" stop-color="#2563eb" stop-opacity="0.95"/>
            <stop offset="55%" stop-color="#3b82f6" stop-opacity="0.55"/>
            <stop offset="100%" stop-color="#3b82f6" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="wh-glow" cx="86%" cy="82%" r="46%">
            <stop offset="0%" stop-color="#fb923c" stop-opacity="0.9"/>
            <stop offset="60%" stop-color="#fdba74" stop-opacity="0.45"/>
            <stop offset="100%" stop-color="#fdba74" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="wh-mist" cx="46%" cy="74%" r="40%">
            <stop offset="0%" stop-color="#fffbeb" stop-opacity="0.9"/>
            <stop offset="55%" stop-color="#fde68a" stop-opacity="0.45"/>
            <stop offset="100%" stop-color="#fde68a" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="wh-m1" x1="0.2" y1="0" x2="0.8" y2="1">
            <stop offset="0%" stop-color="#cbd5e1" stop-opacity="0.62"/>
            <stop offset="100%" stop-color="#e2e8f0" stop-opacity="0.25"/>
          </linearGradient>
          <linearGradient id="wh-m2" x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.52"/>
            <stop offset="55%" stop-color="#fef3c7" stop-opacity="0.68"/>
            <stop offset="100%" stop-color="#fde68a" stop-opacity="0.58"/>
          </linearGradient>
          <linearGradient id="wh-m3" x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0%" stop-color="#e0e7ff" stop-opacity="0.34"/>
            <stop offset="60%" stop-color="#fff7ed" stop-opacity="0.46"/>
            <stop offset="100%" stop-color="#fed7aa" stop-opacity="0.55"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#wh-bg)"/>
        <rect width="800" height="500" fill="url(#wh-sun)"/>
        <rect width="800" height="500" fill="url(#wh-sky)"/>
        <rect width="800" height="500" fill="url(#wh-glow)"/>
        <polygon points="-90,500 85,220 295,500" fill="url(#wh-m1)"/>
        <polygon points="105,500 370,130 620,500" fill="url(#wh-m2)"/>
        <polygon points="395,500 695,88 920,500" fill="url(#wh-m3)"/>
        <rect width="800" height="500" fill="url(#wh-mist)"/>
      </svg>
    `),
  },
  {
    id: "monterey-dusk",
    name: { "zh-CN": "蒙特雷暮色", "en-US": "Monterey Dusk" },
    tone: "dark",
    svgDataUrl: svgToDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="md-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#210b4c"/>
            <stop offset="55%" stop-color="#3b1278"/>
            <stop offset="100%" stop-color="#581c87"/>
          </linearGradient>
          <radialGradient id="md-top" cx="76%" cy="22%" r="38%">
            <stop offset="0%" stop-color="#c026d3" stop-opacity="0.52"/>
            <stop offset="65%" stop-color="#7e22ce" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#7e22ce" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="md-w1" x1="0" y1="0.4" x2="1" y2="0.2">
            <stop offset="0%" stop-color="#4f46e5" stop-opacity="0.72"/>
            <stop offset="50%" stop-color="#8b5cf6" stop-opacity="0.78"/>
            <stop offset="100%" stop-color="#ec4899" stop-opacity="0.82"/>
          </linearGradient>
          <linearGradient id="md-w2" x1="0" y1="0.5" x2="1" y2="0.2">
            <stop offset="0%" stop-color="#6d28d9" stop-opacity="0.85"/>
            <stop offset="48%" stop-color="#a855f7" stop-opacity="0.86"/>
            <stop offset="100%" stop-color="#e879f9" stop-opacity="0.88"/>
          </linearGradient>
          <linearGradient id="md-w3" x1="0" y1="0.6" x2="1" y2="0.3">
            <stop offset="0%" stop-color="#9333ea" stop-opacity="0.88"/>
            <stop offset="55%" stop-color="#c084fc" stop-opacity="0.84"/>
            <stop offset="100%" stop-color="#f0abfc" stop-opacity="0.9"/>
          </linearGradient>
          <radialGradient id="md-sheen" cx="30%" cy="74%" r="36%">
            <stop offset="0%" stop-color="#c4b5fd" stop-opacity="0.42"/>
            <stop offset="100%" stop-color="#c4b5fd" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="800" height="500" fill="url(#md-bg)"/>
        <rect width="800" height="500" fill="url(#md-top)"/>
        <path d="M0,255 C160,210 270,295 450,215 C610,145 710,95 800,72 L800,500 L0,500 Z" fill="url(#md-w1)"/>
        <path d="M0,330 C170,290 295,380 495,280 C645,205 735,165 800,150 L800,500 L0,500 Z" fill="url(#md-w2)"/>
        <path d="M0,415 C195,375 335,445 555,345 C680,288 750,260 800,255 L800,500 L0,500 Z" fill="url(#md-w3)"/>
        <rect width="800" height="500" fill="url(#md-sheen)"/>
      </svg>
    `),
  },
  {
    id: "ventura-glow",
    name: { "zh-CN": "文图拉流光", "en-US": "Ventura Glow" },
    tone: "dark",
    svgDataUrl: svgToDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="vg-sky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#1742b8"/>
            <stop offset="52%" stop-color="#2563eb"/>
            <stop offset="100%" stop-color="#3b82f6"/>
          </linearGradient>
          <radialGradient id="vg-blueglow" cx="72%" cy="24%" r="42%">
            <stop offset="0%" stop-color="#60a5fa" stop-opacity="0.7"/>
            <stop offset="100%" stop-color="#60a5fa" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="vg-arch1" x1="0.15" y1="0.1" x2="0.88" y2="0.95">
            <stop offset="0%" stop-color="#fbbf24"/>
            <stop offset="38%" stop-color="#fb923c"/>
            <stop offset="76%" stop-color="#f97316"/>
            <stop offset="100%" stop-color="#fb7185"/>
          </linearGradient>
          <linearGradient id="vg-arch2" x1="0.1" y1="0.2" x2="0.9" y2="0.9">
            <stop offset="0%" stop-color="#fdba74" stop-opacity="0.72"/>
            <stop offset="48%" stop-color="#fb7185" stop-opacity="0.82"/>
            <stop offset="100%" stop-color="#f43f5e" stop-opacity="0.88"/>
          </linearGradient>
          <radialGradient id="vg-highlight" cx="44%" cy="68%" r="36%">
            <stop offset="0%" stop-color="#fef3c7" stop-opacity="0.58"/>
            <stop offset="65%" stop-color="#fdba74" stop-opacity="0.2"/>
            <stop offset="100%" stop-color="#fdba74" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="800" height="500" fill="url(#vg-sky)"/>
        <rect width="800" height="500" fill="url(#vg-blueglow)"/>
        <path d="M-40,500 C70,220 265,120 470,185 C635,238 745,320 840,390 L840,520 L-40,520 Z" fill="url(#vg-arch1)"/>
        <path d="M40,520 C175,300 390,235 615,310 C715,342 780,382 840,425 L840,520 Z" fill="url(#vg-arch2)"/>
        <rect width="800" height="500" fill="url(#vg-highlight)"/>
      </svg>
    `),
  },
  {
    id: "aurora-teal",
    name: { "zh-CN": "极光碧影", "en-US": "Aurora Teal" },
    tone: "dark",
    svgDataUrl: svgToDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="at-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#051c24"/>
            <stop offset="50%" stop-color="#093640"/>
            <stop offset="100%" stop-color="#0d4a4e"/>
          </linearGradient>
          <radialGradient id="at-top" cx="28%" cy="22%" r="44%">
            <stop offset="0%" stop-color="#0284c7" stop-opacity="0.5"/>
            <stop offset="60%" stop-color="#0e7490" stop-opacity="0.2"/>
            <stop offset="100%" stop-color="#0e7490" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="at-w1" x1="0" y1="0.7" x2="1" y2="0.15">
            <stop offset="0%" stop-color="#0d9488" stop-opacity="0.82"/>
            <stop offset="55%" stop-color="#14b8a6" stop-opacity="0.72"/>
            <stop offset="100%" stop-color="#6ee7b7" stop-opacity="0.62"/>
          </linearGradient>
          <linearGradient id="at-w2" x1="0" y1="0.8" x2="1" y2="0.25">
            <stop offset="0%" stop-color="#0f766e" stop-opacity="0.88"/>
            <stop offset="50%" stop-color="#2dd4bf" stop-opacity="0.82"/>
            <stop offset="100%" stop-color="#5eead4" stop-opacity="0.88"/>
          </linearGradient>
          <radialGradient id="at-glow" cx="72%" cy="62%" r="42%">
            <stop offset="0%" stop-color="#5eead4" stop-opacity="0.5"/>
            <stop offset="100%" stop-color="#5eead4" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="800" height="500" fill="url(#at-bg)"/>
        <rect width="800" height="500" fill="url(#at-top)"/>
        <path d="M0,335 C180,270 300,325 490,205 C620,122 720,98 800,88 L800,500 L0,500 Z" fill="url(#at-w1)"/>
        <path d="M0,435 C210,360 365,390 565,275 C675,212 745,190 800,180 L800,500 L0,500 Z" fill="url(#at-w2)"/>
        <rect width="800" height="500" fill="url(#at-glow)"/>
      </svg>
    `),
  },
  {
    id: "prism-ribbon",
    name: { "zh-CN": "棱镜丝带", "en-US": "Prism Ribbon" },
    tone: "light",
    svgDataUrl: svgToDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="pr-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#fbcfe8"/>
            <stop offset="48%" stop-color="#fed7aa"/>
            <stop offset="100%" stop-color="#c7d2fe"/>
          </linearGradient>
          <linearGradient id="pr-w1" x1="0" y1="0.2" x2="1" y2="0.6">
            <stop offset="0%" stop-color="#fb923c" stop-opacity="0.88"/>
            <stop offset="48%" stop-color="#fdba74" stop-opacity="0.85"/>
            <stop offset="100%" stop-color="#e879f9" stop-opacity="0.72"/>
          </linearGradient>
          <linearGradient id="pr-w2" x1="0" y1="0.3" x2="1" y2="0.7">
            <stop offset="0%" stop-color="#a5b4fc" stop-opacity="0.86"/>
            <stop offset="52%" stop-color="#c4b5fd" stop-opacity="0.82"/>
            <stop offset="100%" stop-color="#93c5fd" stop-opacity="0.9"/>
          </linearGradient>
          <linearGradient id="pr-w3" x1="0" y1="0.5" x2="1" y2="0.5">
            <stop offset="0%" stop-color="#93c5fd" stop-opacity="0.9"/>
            <stop offset="60%" stop-color="#bfdbfe" stop-opacity="0.85"/>
            <stop offset="100%" stop-color="#ddd6fe" stop-opacity="0.9"/>
          </linearGradient>
          <radialGradient id="pr-orb" cx="52%" cy="54%" r="34%">
            <stop offset="0%" stop-color="#fffbeb" stop-opacity="0.65"/>
            <stop offset="60%" stop-color="#fde68a" stop-opacity="0.26"/>
            <stop offset="100%" stop-color="#fde68a" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="800" height="500" fill="url(#pr-bg)"/>
        <path d="M0,120 C190,72 340,210 555,112 C665,62 745,58 800,74 L800,500 L0,500 Z" fill="url(#pr-w1)"/>
        <path d="M0,315 C220,260 390,375 615,270 C705,228 760,212 800,218 L800,500 L0,500 Z" fill="url(#pr-w2)"/>
        <path d="M0,410 C215,368 415,442 645,358 C725,330 770,322 800,330 L800,500 L0,500 Z" fill="url(#pr-w3)"/>
        <rect width="800" height="500" fill="url(#pr-orb)"/>
      </svg>
    `),
  },
  {
    id: "midnight-nebula",
    name: { "zh-CN": "午夜星云", "en-US": "Midnight Nebula" },
    tone: "dark",
    svgDataUrl: svgToDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="mn-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#050b19"/>
            <stop offset="50%" stop-color="#0b132b"/>
            <stop offset="100%" stop-color="#11102a"/>
          </linearGradient>
          <radialGradient id="mn-blue" cx="22%" cy="28%" r="44%">
            <stop offset="0%" stop-color="#2563eb" stop-opacity="0.72"/>
            <stop offset="55%" stop-color="#1d4ed8" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#1d4ed8" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mn-teal" cx="72%" cy="24%" r="40%">
            <stop offset="0%" stop-color="#0d9488" stop-opacity="0.62"/>
            <stop offset="55%" stop-color="#0e7490" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#0e7490" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mn-purple" cx="76%" cy="76%" r="46%">
            <stop offset="0%" stop-color="#9333ea" stop-opacity="0.78"/>
            <stop offset="55%" stop-color="#6d28d9" stop-opacity="0.34"/>
            <stop offset="100%" stop-color="#6d28d9" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="mn-band" x1="0" y1="0.8" x2="1" y2="0.2">
            <stop offset="0%" stop-color="#1e293b" stop-opacity="0.35"/>
            <stop offset="50%" stop-color="#4338ca" stop-opacity="0.36"/>
            <stop offset="100%" stop-color="#7e22ce" stop-opacity="0.28"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#mn-bg)"/>
        <rect width="800" height="500" fill="url(#mn-blue)"/>
        <rect width="800" height="500" fill="url(#mn-teal)"/>
        <path d="M0,365 C220,320 380,220 600,190 C705,175 760,185 800,198 L800,500 L0,500 Z" fill="url(#mn-band)"/>
        <rect width="800" height="500" fill="url(#mn-purple)"/>
      </svg>
    `),
  },
  {
    id: "mist-pastel",
    name: { "zh-CN": "薄雾柔彩", "en-US": "Mist Pastel" },
    tone: "light",
    svgDataUrl: svgToDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="mp-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#fdf4ff"/>
            <stop offset="50%" stop-color="#f8fafc"/>
            <stop offset="100%" stop-color="#f0fdf4"/>
          </linearGradient>
          <radialGradient id="mp-pink" cx="20%" cy="22%" r="52%">
            <stop offset="0%" stop-color="#f9a8d4" stop-opacity="0.72"/>
            <stop offset="60%" stop-color="#fbcfe8" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="#fbcfe8" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mp-blue" cx="84%" cy="22%" r="52%">
            <stop offset="0%" stop-color="#93c5fd" stop-opacity="0.72"/>
            <stop offset="60%" stop-color="#bae6fd" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="#bae6fd" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mp-cream" cx="22%" cy="82%" r="50%">
            <stop offset="0%" stop-color="#fde68a" stop-opacity="0.62"/>
            <stop offset="60%" stop-color="#fef3c7" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#fef3c7" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mp-mint" cx="68%" cy="84%" r="54%">
            <stop offset="0%" stop-color="#86efac" stop-opacity="0.6"/>
            <stop offset="58%" stop-color="#bbf7d0" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#bbf7d0" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="mp-lilac" cx="52%" cy="46%" r="42%">
            <stop offset="0%" stop-color="#e0e7ff" stop-opacity="0.45"/>
            <stop offset="100%" stop-color="#e0e7ff" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="800" height="500" fill="url(#mp-bg)"/>
        <rect width="800" height="500" fill="url(#mp-pink)"/>
        <rect width="800" height="500" fill="url(#mp-blue)"/>
        <rect width="800" height="500" fill="url(#mp-cream)"/>
        <rect width="800" height="500" fill="url(#mp-mint)"/>
        <rect width="800" height="500" fill="url(#mp-lilac)"/>
      </svg>
    `),
  },
];

export const SOLID_BACKGROUND_PRESETS: SolidBackgroundPreset[] = [
  { id: "snow", color: "#f8fafc", name: { "zh-CN": "极简雪白", "en-US": "Snow White" }, tone: "light" },
  { id: "sand", color: "#f4efe6", name: { "zh-CN": "暖沙米白", "en-US": "Warm Sand" }, tone: "light" },
  { id: "mist-gray", color: "#e2e8f0", name: { "zh-CN": "晨雾浅灰", "en-US": "Mist Gray" }, tone: "light" },
  { id: "sky-tint", color: "#dbeafe", name: { "zh-CN": "晴空淡蓝", "en-US": "Sky Tint" }, tone: "light" },
  { id: "sakura", color: "#fce7f3", name: { "zh-CN": "樱花粉雾", "en-US": "Sakura Blush" }, tone: "light" },
  { id: "celadon", color: "#d1fae5", name: { "zh-CN": "青瓷薄荷", "en-US": "Celadon Mint" }, tone: "light" },
  { id: "lavender", color: "#ede9fe", name: { "zh-CN": "柔薰衣草", "en-US": "Soft Lavender" }, tone: "light" },
  { id: "slate-dark", color: "#1e293b", name: { "zh-CN": "炭墨深灰", "en-US": "Charcoal Slate" }, tone: "dark" },
  { id: "deep-indigo", color: "#0f172a", name: { "zh-CN": "深海靛蓝", "en-US": "Deep Indigo" }, tone: "dark" },
  { id: "pine-night", color: "#0c2620", name: { "zh-CN": "暗夜松绿", "en-US": "Pine Night" }, tone: "dark" },
  { id: "dusk-violet", color: "#1e1338", name: { "zh-CN": "暮色深紫", "en-US": "Dusk Violet" }, tone: "dark" },
  { id: "obsidian", color: "#111318", name: { "zh-CN": "曜石纯黑", "en-US": "Obsidian" }, tone: "dark" },
];

export function findGradientPreset(id: string | null | undefined): GradientBackgroundPreset | undefined {
  if (!id) return undefined;
  return GRADIENT_BACKGROUND_PRESETS.find((p) => p.id === id);
}
