export type LoopMode = 'loop' | 'ping-pong' | 'freeze';
export type EasingMode = 'sine' | 'breathing' | 'elastic';
export type MouseMode = 'combined' | 'light' | 'warp' | 'dissolve';
export type WordmarkBlend = 'normal' | 'screen' | 'difference';

export interface AuraPalette {
  id: string;
  name: string;
  coreHighlight: string;
  coreFill: string;
  edgeHalo: string;
  outerBloom: string;
}

export const CURATED_PALETTES: readonly AuraPalette[] = [
  {
    id: 'magma-cobalt',
    name: 'Magma / Cobalt',
    coreHighlight: '#FFB366',
    coreFill: '#FF3A0A',
    edgeHalo: '#245CFF',
    outerBloom: '#07144F',
  },
  {
    id: 'mercury-ultraviolet',
    name: 'Mercury / Indigo',
    coreHighlight: '#F4F6FF',
    coreFill: '#A7B3D1',
    edgeHalo: '#6248FF',
    outerBloom: '#150B4A',
  },
  {
    id: 'viridian-abyss',
    name: 'Viridian / Abyss',
    coreHighlight: '#C4FFE2',
    coreFill: '#0EB377',
    edgeHalo: '#1870F5',
    outerBloom: '#041C38',
  },
  {
    id: 'amber-crimson',
    name: 'Amber / Crimson',
    coreHighlight: '#FFE09E',
    coreFill: '#E06816',
    edgeHalo: '#C81B54',
    outerBloom: '#3A0618',
  },
  {
    id: 'bone-sapphire',
    name: 'Bone / Sapphire',
    coreHighlight: '#FFF7E8',
    coreFill: '#D9C8AE',
    edgeHalo: '#3578F0',
    outerBloom: '#08153A',
  },
] as const;

export interface RareTunerConfig {
  // 01 · Color & Thermal Aura
  paletteId: string;
  coreHighlight: string;
  coreFill: string;
  edgeHalo: string;
  outerBloom: string;
  glowIntensity: number;
  auraScale: number;
  depthRelief: number;
  chromaticSpread: number;
  vignette: number;
  filmGrain: number;

  // 02 · Fluid & Flow
  warpStrength: number;
  flowComplexity: number;
  auraOffsetY: number;

  // 03 · Soma Wordmark ("rare")
  wordmarkText: string;
  wordmarkScale: number;
  wordmarkTracking: number;
  wordmarkPosY: number;
  wordmarkOpacity: number;
  wordmarkBlend: WordmarkBlend;
  wordmarkGlow: number;
  wordmarkDepth: number;
  inkBleedBlur: number;
  inkThreshold: number;
  grainDissolve: number;
  grainTransparency: number;
  grainSize: number;
  widthWaveAmp: number;
  widthWaveFreq: number;

  // 04 · Motion & Timing
  speed: number;
  loopDuration: number;
  loopMode: LoopMode;
  auraFlowSpeed: number;
  dissolveSpeed: number;
  easingMode: EasingMode;

  // 05 · Mouse Reactivity
  mouseEnabled: boolean;
  mouseMode: MouseMode;
  mouseStrength: number;
  mouseDamping: number;
  mouseRadius: number;
}

export const BAKED_PRESET: RareTunerConfig = {
  paletteId: 'mercury-ultraviolet',
  coreHighlight: '#F4F6FF',
  coreFill: '#A7B3D1',
  edgeHalo: '#6248FF',
  outerBloom: '#150B4A',
  glowIntensity: 1.4,
  auraScale: 2.2,
  depthRelief: 0.34,
  chromaticSpread: 0.8,
  vignette: 0.27,
  filmGrain: 0.106,

  warpStrength: 0.44,
  flowComplexity: 0.5,
  auraOffsetY: 0.35,

  wordmarkText: 'rare',
  wordmarkScale: 2.47,
  wordmarkTracking: -0.16,
  wordmarkPosY: -3,
  wordmarkOpacity: 1,
  wordmarkBlend: 'normal',
  wordmarkGlow: 0,
  wordmarkDepth: 0,
  inkBleedBlur: 0.05,
  inkThreshold: 0.1,
  grainDissolve: 0,
  grainTransparency: 0,
  grainSize: 1,
  widthWaveAmp: 0.02,
  widthWaveFreq: 0.75,

  speed: 1,
  loopDuration: 10,
  loopMode: 'loop',
  auraFlowSpeed: 0.85,
  dissolveSpeed: 1,
  easingMode: 'sine',

  mouseEnabled: true,
  mouseMode: 'combined',
  mouseStrength: 0.72,
  mouseDamping: 0.07,
  mouseRadius: 0.5,
};

const STORAGE_KEY = 'rare_local_tuner_v5';

export function loadTunerConfig(): RareTunerConfig {
  if (!import.meta.env.DEV) {
    return BAKED_PRESET;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return BAKED_PRESET;
    const parsed = JSON.parse(raw) as Partial<RareTunerConfig>;
    return { ...BAKED_PRESET, ...parsed };
  } catch {
    return BAKED_PRESET;
  }
}

export function saveTunerConfig(config: RareTunerConfig): void {
  if (!import.meta.env.DEV) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export function hexToRgbNormalized(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [1, 1, 1];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export function applyLoopCurve(rawPhase: number, mode: LoopMode, easing: EasingMode): number {
  if (mode === 'freeze') return rawPhase;
  const wrapped = ((rawPhase % 1) + 1) % 1;
  const ping = mode === 'ping-pong' ? (wrapped < 0.5 ? wrapped * 2 : (1 - wrapped) * 2) : wrapped;

  if (easing === 'breathing') {
    return 0.5 - 0.5 * Math.cos(ping * Math.PI * (mode === 'ping-pong' ? 1 : 2));
  }
  if (easing === 'elastic') {
    const s = Math.sin(ping * Math.PI * 2);
    return 0.5 + 0.5 * Math.sign(s) * Math.pow(Math.abs(s), 0.72);
  }
  return ping;
}

export function formatBakedPresetTs(config: RareTunerConfig): string {
  return `// Paste into apps/web/src/lib/tuner-config.ts as BAKED_PRESET\nexport const BAKED_PRESET: RareTunerConfig = ${JSON.stringify(config, null, 2)};\n`;
}
