import { SlidersHorizontal } from 'lucide-react';
import type { MutableRefObject } from 'react';
import { CURATED_PALETTES, type RareTunerConfig } from '../lib/tuner-config';
import { SomaWordmarkCanvas } from './SomaWordmarkCanvas';
import { ThermalAuraCanvas } from './ThermalAuraCanvas';

export interface RareHeroStageProps {
  config: RareTunerConfig;
  timeRef: MutableRefObject<number>;
  mouseRef: MutableRefObject<{ x: number; y: number; active: boolean }>;
  showStylePill?: boolean;
  onCyclePalette?: () => void;
  onOpenTuner?: () => void;
  className?: string;
}

export function RareHeroStage({
  config,
  timeRef,
  mouseRef,
  showStylePill = true,
  onCyclePalette,
  onOpenTuner,
  className = '',
}: RareHeroStageProps) {
  const activePalette =
    CURATED_PALETTES.find((p) => p.id === config.paletteId) ?? CURATED_PALETTES[0]!;

  return (
    <section
      className={`relative w-full h-full overflow-hidden bg-black select-none ${className}`}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        mouseRef.current.x = (e.clientX - rect.left) / Math.max(rect.width, 1);
        mouseRef.current.y = (e.clientY - rect.top) / Math.max(rect.height, 1);
        mouseRef.current.active = true;
      }}
      onPointerLeave={() => {
        mouseRef.current.active = false;
      }}
    >
      {/* Full-bleed sculptural volumetric thermal aura (no monogram R, pure living light & depth) */}
      <ThermalAuraCanvas
        config={config}
        timeRef={timeRef}
        mouseRef={mouseRef}
        className="absolute inset-0 w-full h-full block"
      />

      {/* Local dev-only shortcut to open /tuner */}
      {onOpenTuner && (
        <button
          type="button"
          onClick={onOpenTuner}
          className="absolute top-5 right-6 z-20 inline-flex items-center gap-1.5 rounded-[7px] bg-black/55 hover:bg-black/80 border border-white/15 px-2.5 py-1.5 text-[11.5px] font-medium text-white/80 hover:text-white backdrop-blur-sm transition-colors cursor-pointer"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} />
          Tuner (Local)
        </button>
      )}

      {/* White "rare" wordmark — freely scalable up to 320% and pushable below bottom edge (negative %) */}
      <div
        className="pointer-events-none absolute inset-x-0 z-10 flex justify-center overflow-visible"
        style={{
          bottom: `${config.wordmarkPosY}%`,
          mixBlendMode: config.wordmarkBlend,
        }}
      >
        <div
          className="shrink-0 aspect-[1600/460]"
          style={{
            width: `${Math.round(58 * config.wordmarkScale)}vw`,
            minWidth: `${Math.round(280 * config.wordmarkScale)}px`,
            filter:
              config.wordmarkDepth > 0.01
                ? `drop-shadow(0 ${Math.round(12 * config.wordmarkDepth)}px ${Math.round(38 * config.wordmarkDepth)}px rgba(0,0,0,${(0.62 * config.wordmarkDepth).toFixed(2)}))`
                : undefined,
          }}
        >
          <SomaWordmarkCanvas
            config={config}
            timeRef={timeRef}
            mouseRef={mouseRef}
            className="w-full h-full block"
          />
        </div>
      </div>

      {/* Minimal Amos-style floating Style switcher pill (bottom-right only — zero slop copy) */}
      {showStylePill && onCyclePalette && (
        <button
          type="button"
          onClick={onCyclePalette}
          title={`Style: ${activePalette.name}`}
          className="absolute bottom-6 right-6 z-20 inline-flex items-center gap-2 rounded-[7px] bg-white/92 hover:bg-white text-[#0D0E12] px-3 py-1.5 text-[11.5px] font-medium shadow-[0_8px_28px_rgba(0,0,0,0.55)] active:scale-[0.96] transition-[transform,background-color] duration-150 cursor-pointer"
        >
          <span
            className="h-2.5 w-2.5 rounded-full shrink-0"
            style={{
              background: `linear-gradient(135deg, ${config.coreFill}, ${config.edgeHalo})`,
            }}
          />
          <span>Style</span>
        </button>
      )}
    </section>
  );
}
