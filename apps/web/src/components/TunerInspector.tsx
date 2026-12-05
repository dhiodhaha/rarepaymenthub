import {
  Check,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  BAKED_PRESET,
  CURATED_PALETTES,
  formatBakedPresetTs,
  type EasingMode,
  type LoopMode,
  type MouseMode,
  type RareTunerConfig,
  type WordmarkBlend,
} from '../lib/tuner-config';

export interface TunerInspectorProps {
  config: RareTunerConfig;
  onChange: (patch: Partial<RareTunerConfig>) => void;
  onReset: () => void;
  onOpenHero: () => void;
}

type GroupKey = 'aura' | 'fluid' | 'soma' | 'motion' | 'mouse' | 'export';

export function TunerInspector({
  config,
  onChange,
  onReset,
  onOpenHero,
}: TunerInspectorProps) {
  const [openGroups, setOpenGroups] = useState<Record<GroupKey, boolean>>({
    aura: false,
    fluid: false,
    soma: true,
    motion: false,
    mouse: false,
    export: false,
  });

  const [copiedBaked, setCopiedBaked] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  function toggleGroup(key: GroupKey) {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function applyPalette(paletteId: string) {
    const p = CURATED_PALETTES.find((item) => item.id === paletteId);
    if (!p) return;
    onChange({
      paletteId: p.id,
      coreHighlight: p.coreHighlight,
      coreFill: p.coreFill,
      edgeHalo: p.edgeHalo,
      outerBloom: p.outerBloom,
    });
  }

  async function handleCopyBakedTs() {
    try {
      await navigator.clipboard.writeText(formatBakedPresetTs(config));
      setCopiedBaked(true);
      setTimeout(() => setCopiedBaked(false), 1800);
    } catch {
      // ignore
    }
  }

  async function handleCopyJson() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(config, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1600);
    } catch {
      // ignore
    }
  }

  function handleImport() {
    try {
      const parsed = JSON.parse(importText) as Partial<RareTunerConfig>;
      onChange({ ...BAKED_PRESET, ...parsed });
      setImportError(null);
      setImportText('');
    } catch {
      setImportError('Invalid JSON');
    }
  }

  return (
    <aside className="w-[336px] shrink-0 h-full bg-[#0C0D11] border-l border-[#1E2029] flex flex-col text-[12px] text-[#D7DAE3]">
      <div className="h-11 px-3.5 border-b border-[#1E2029] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#FF3A0A]" />
          <span className="font-mono text-[11px] font-medium tracking-[0.05em] text-white uppercase">
            Effect Controls · Local
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onReset}
            className="h-6 px-2 rounded-[5px] bg-[#161821] hover:bg-[#202330] text-[#9EA4B5] hover:text-white inline-flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.7} />
            Reset
          </button>
          <button
            type="button"
            onClick={onOpenHero}
            className="h-6 px-2 rounded-[5px] bg-[#161821] hover:bg-[#202330] text-[#D7DAE3] hover:text-white inline-flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
          >
            Preview
            <ExternalLink className="h-3 w-3" strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {/* Curated style swatches */}
      <div className="px-3.5 py-2.5 border-b border-[#1E2029] shrink-0">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] text-[#7E8599]">Palette</span>
          <span className="font-mono text-[10.5px] text-[#9EA4B5]">
            {CURATED_PALETTES.find((p) => p.id === config.paletteId)?.name ?? 'Custom'}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {CURATED_PALETTES.map((p) => {
            const active = config.paletteId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                title={p.name}
                onClick={() => applyPalette(p.id)}
                className={`h-7 rounded-[6px] p-[2px] cursor-pointer transition-transform active:scale-[0.95] ${
                  active ? 'ring-1.5 ring-white' : 'ring-1 ring-[#262936] hover:ring-[#444A61]'
                }`}
              >
                <span
                  className="block w-full h-full rounded-[4px]"
                  style={{
                    background: `linear-gradient(135deg, ${p.coreHighlight} 0%, ${p.coreFill} 45%, ${p.edgeHalo} 100%)`,
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* After Effects–style collapsible effect groups */}
      <div className="flex-1 overflow-y-auto ae-scroll divide-y divide-[#1A1C24]">
        <AeGroup
          index="01"
          title="Color, Glow & Depth"
          open={openGroups.aura}
          onToggle={() => toggleGroup('aura')}
        >
          <div className="grid grid-cols-2 gap-2">
            <ColorSwatchRow
              label="Highlight"
              value={config.coreHighlight}
              onChange={(v) => onChange({ paletteId: 'custom', coreHighlight: v })}
            />
            <ColorSwatchRow
              label="Core"
              value={config.coreFill}
              onChange={(v) => onChange({ paletteId: 'custom', coreFill: v })}
            />
            <ColorSwatchRow
              label="Halo"
              value={config.edgeHalo}
              onChange={(v) => onChange({ paletteId: 'custom', edgeHalo: v })}
            />
            <ColorSwatchRow
              label="Abyss"
              value={config.outerBloom}
              onChange={(v) => onChange({ paletteId: 'custom', outerBloom: v })}
            />
          </div>

          <SliderRow
            label="Glow Intensity"
            value={config.glowIntensity}
            min={0.3}
            max={2.2}
            step={0.02}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ glowIntensity: v })}
          />
          <SliderRow
            label="3D Depth Relief"
            value={config.depthRelief}
            min={0}
            max={1.5}
            step={0.02}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ depthRelief: v })}
          />
          <SliderRow
            label="Chromatic Dispersion"
            value={config.chromaticSpread}
            min={0}
            max={1.6}
            step={0.02}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onChange({ chromaticSpread: v })}
          />
          <SliderRow
            label="Vignette"
            value={config.vignette}
            min={0}
            max={1.0}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ vignette: v })}
          />
          <SliderRow
            label="Film Grain"
            value={config.filmGrain}
            min={0}
            max={0.12}
            step={0.002}
            format={(v) => `${Math.round(v * 1000)}`}
            onChange={(v) => onChange({ filmGrain: v })}
          />
        </AeGroup>

        <AeGroup
          index="02"
          title="Fluid Geometry"
          open={openGroups.fluid}
          onToggle={() => toggleGroup('fluid')}
        >
          <SliderRow
            label="Field Scale"
            value={config.auraScale}
            min={0.5}
            max={3.5}
            step={0.02}
            format={(v) => `${v.toFixed(2)}x`}
            onChange={(v) => onChange({ auraScale: v })}
          />
          <SliderRow
            label="Silk Warp"
            value={config.warpStrength}
            min={0.1}
            max={2.5}
            step={0.02}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onChange({ warpStrength: v })}
          />
          <SliderRow
            label="Fold Complexity"
            value={config.flowComplexity}
            min={0.3}
            max={2.2}
            step={0.02}
            format={(v) => `${v.toFixed(2)}x`}
            onChange={(v) => onChange({ flowComplexity: v })}
          />
          <SliderRow
            label="Vertical Center"
            value={config.auraOffsetY}
            min={-0.6}
            max={0.65}
            step={0.01}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onChange({ auraOffsetY: v })}
          />
        </AeGroup>

        <AeGroup
          index="03"
          title="Soma Wordmark"
          open={openGroups.soma}
          onToggle={() => toggleGroup('soma')}
        >
          <div className="grid grid-cols-[64px_1fr] gap-2 items-center">
            <span className="text-[#8B92A6]">Text</span>
            <input
              type="text"
              maxLength={12}
              value={config.wordmarkText}
              onChange={(e) => onChange({ wordmarkText: e.target.value })}
              className="h-7 rounded-[5px] bg-[#14161E] border border-[#252836] px-2 font-mono text-[12px] text-white focus:outline-none focus:border-white/50"
            />
          </div>

          <SegmentedRow<WordmarkBlend>
            label="Blend"
            value={config.wordmarkBlend}
            onChange={(v) => onChange({ wordmarkBlend: v })}
            options={[
              { value: 'normal', label: 'Normal' },
              { value: 'screen', label: 'Screen' },
              { value: 'difference', label: 'Invert' },
            ]}
          />
          <SliderRow
            label="Size"
            value={config.wordmarkScale}
            min={0.35}
            max={3.2}
            step={0.02}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ wordmarkScale: v })}
          />
          <SliderRow
            label="Bottom Offset"
            value={config.wordmarkPosY}
            min={-25}
            max={45}
            step={0.5}
            format={(v) => `${v.toFixed(1)}%`}
            onChange={(v) => onChange({ wordmarkPosY: v })}
          />
          <SliderRow
            label="Letter Spacing"
            value={config.wordmarkTracking}
            min={-0.16}
            max={0.22}
            step={0.005}
            format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(3)}em`}
            onChange={(v) => onChange({ wordmarkTracking: v })}
          />
          <SliderRow
            label="Wordmark Glow"
            value={config.wordmarkGlow}
            min={0}
            max={1.6}
            step={0.02}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ wordmarkGlow: v })}
          />
          <SliderRow
            label="Wordmark Depth"
            value={config.wordmarkDepth}
            min={0}
            max={1.5}
            step={0.02}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ wordmarkDepth: v })}
          />
          <SliderRow
            label="Ink-Bleed Blur"
            value={config.inkBleedBlur}
            min={0.05}
            max={2.2}
            step={0.02}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onChange({ inkBleedBlur: v })}
          />
          <SliderRow
            label="Ink Threshold"
            value={config.inkThreshold}
            min={0.1}
            max={0.75}
            step={0.01}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onChange({ inkThreshold: v })}
          />
          <SliderRow
            label="Grain Dissolve"
            value={config.grainDissolve}
            min={0}
            max={1.2}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ grainDissolve: v })}
          />
          <SliderRow
            label="Noise Transparency"
            value={config.grainTransparency}
            min={0}
            max={1.0}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ grainTransparency: v })}
          />
          <SliderRow
            label="Grain Size"
            value={config.grainSize}
            min={0.5}
            max={3.0}
            step={0.1}
            format={(v) => `${v.toFixed(1)}px`}
            onChange={(v) => onChange({ grainSize: v })}
          />
          <SliderRow
            label="Width Wave"
            value={config.widthWaveAmp}
            min={0}
            max={0.35}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ widthWaveAmp: v })}
          />
          <SliderRow
            label="Wave Cycles"
            value={config.widthWaveFreq}
            min={0.25}
            max={3.0}
            step={0.05}
            format={(v) => `${v.toFixed(2)}x`}
            onChange={(v) => onChange({ widthWaveFreq: v })}
          />
          <SliderRow
            label="Opacity"
            value={config.wordmarkOpacity}
            min={0.1}
            max={1.0}
            step={0.01}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ wordmarkOpacity: v })}
          />
        </AeGroup>

        <AeGroup
          index="04"
          title="Motion & Timing"
          open={openGroups.motion}
          onToggle={() => toggleGroup('motion')}
        >
          <SegmentedRow<LoopMode>
            label="Loop"
            value={config.loopMode}
            onChange={(v) => onChange({ loopMode: v })}
            options={[
              { value: 'loop', label: 'Loop' },
              { value: 'ping-pong', label: 'Ping-Pong' },
              { value: 'freeze', label: 'Freeze' },
            ]}
          />
          <SegmentedRow<EasingMode>
            label="Curve"
            value={config.easingMode}
            onChange={(v) => onChange({ easingMode: v })}
            options={[
              { value: 'sine', label: 'Linear' },
              { value: 'breathing', label: 'Breathe' },
              { value: 'elastic', label: 'Elastic' },
            ]}
          />
          <SliderRow
            label="Global Speed"
            value={config.speed}
            min={0}
            max={3.0}
            step={0.05}
            format={(v) => `${v.toFixed(2)}x`}
            onChange={(v) => onChange({ speed: v })}
          />
          <SliderRow
            label="Loop Duration"
            value={config.loopDuration}
            min={2}
            max={24}
            step={0.5}
            format={(v) => `${v.toFixed(1)}s`}
            onChange={(v) => onChange({ loopDuration: v })}
          />
          <SliderRow
            label="Aura Flow Speed"
            value={config.auraFlowSpeed}
            min={0}
            max={2.5}
            step={0.05}
            format={(v) => `${v.toFixed(2)}x`}
            onChange={(v) => onChange({ auraFlowSpeed: v })}
          />
          <SliderRow
            label="Dissolve Speed"
            value={config.dissolveSpeed}
            min={0.2}
            max={3.0}
            step={0.1}
            format={(v) => `${v.toFixed(1)}x`}
            onChange={(v) => onChange({ dissolveSpeed: v })}
          />
        </AeGroup>

        <AeGroup
          index="05"
          title="Mouse Reactivity"
          open={openGroups.mouse}
          onToggle={() => toggleGroup('mouse')}
        >
          <ToggleRow
            label="React to Cursor"
            checked={config.mouseEnabled}
            onChange={(v) => onChange({ mouseEnabled: v })}
          />
          <SegmentedRow<MouseMode>
            label="Mode"
            value={config.mouseMode}
            onChange={(v) => onChange({ mouseMode: v })}
            options={[
              { value: 'combined', label: 'All' },
              { value: 'light', label: 'Light' },
              { value: 'warp', label: 'Warp' },
              { value: 'dissolve', label: 'Ripple' },
            ]}
          />
          <SliderRow
            label="Strength"
            value={config.mouseStrength}
            min={0}
            max={1.6}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ mouseStrength: v })}
          />
          <SliderRow
            label="Damping"
            value={config.mouseDamping}
            min={0.02}
            max={0.35}
            step={0.01}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onChange({ mouseDamping: v })}
          />
          <SliderRow
            label="Radius"
            value={config.mouseRadius}
            min={0.1}
            max={0.75}
            step={0.01}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onChange({ mouseRadius: v })}
          />
        </AeGroup>

        <AeGroup
          index="06"
          title="Import / JSON"
          open={openGroups.export}
          onToggle={() => toggleGroup('export')}
        >
          <button
            type="button"
            onClick={handleCopyJson}
            className="w-full h-7 rounded-[6px] bg-[#171923] hover:bg-[#202332] border border-[#262938] text-white inline-flex items-center justify-center gap-1.5 text-[11.5px] cursor-pointer"
          >
            {copiedJson ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" strokeWidth={2} />
                Copied JSON
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
                Copy Raw JSON
              </>
            )}
          </button>

          <textarea
            rows={3}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Paste JSON preset…"
            className="w-full rounded-[6px] bg-[#12141C] border border-[#252836] p-2 font-mono text-[11px] text-white placeholder:text-[#5B6275] focus:outline-none focus:border-white/40"
          />
          {importError && <div className="text-[11px] text-rose-400">{importError}</div>}
          <button
            type="button"
            disabled={!importText.trim()}
            onClick={handleImport}
            className="w-full h-7 rounded-[6px] bg-[#171923] hover:bg-[#202332] border border-[#262938] text-[#D7DAE3] disabled:opacity-40 inline-flex items-center justify-center gap-1.5 text-[11.5px] cursor-pointer"
          >
            <Upload className="h-3 w-3" strokeWidth={1.7} />
            Load JSON
          </button>
        </AeGroup>
      </div>

      {/* Bake button for local -> production */}
      <div className="p-3 border-t border-[#1E2029] shrink-0">
        <button
          type="button"
          onClick={handleCopyBakedTs}
          className="w-full h-8 rounded-[7px] bg-white hover:bg-[#ECEEF4] text-[#0B0C10] font-semibold text-[12px] inline-flex items-center justify-center gap-1.5 active:scale-[0.97] transition-[transform,background-color] duration-150 cursor-pointer"
        >
          {copiedBaked ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-700" strokeWidth={2.2} />
              Copied BAKED_PRESET
            </>
          ) : (
            <>
              <Code2 className="h-3.5 w-3.5" strokeWidth={1.8} />
              Copy BAKED_PRESET for Deploy
            </>
          )}
        </button>
      </div>
    </aside>
  );
}

export interface TransportBarProps {
  playing: boolean;
  onTogglePlay: () => void;
  currentTime: number;
  duration: number;
  onScrub: (timeSec: number) => void;
  loopMode: LoopMode;
  showStylePill: boolean;
  onToggleStylePill: () => void;
}

export function TransportBar({
  playing,
  onTogglePlay,
  currentTime,
  duration,
  onScrub,
  loopMode,
  showStylePill,
  onToggleStylePill,
}: TransportBarProps) {
  const safeDur = Math.max(duration, 0.5);
  const displayTime = ((currentTime % safeDur) + safeDur) % safeDur;

  return (
    <div className="h-11 bg-[#0C0D11] border-t border-[#1E2029] px-4 flex items-center gap-3.5 text-[11.5px] text-[#9EA4B5] shrink-0">
      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={playing ? 'Pause timeline' : 'Play timeline'}
        className="h-7 w-7 rounded-[6px] bg-[#171923] hover:bg-[#232635] text-white inline-flex items-center justify-center active:scale-[0.95] transition-[transform,background-color] cursor-pointer"
      >
        {playing ? (
          <Pause className="h-3.5 w-3.5" strokeWidth={2} />
        ) : (
          <Play className="h-3.5 w-3.5 translate-x-[0.5px]" strokeWidth={2} />
        )}
      </button>

      <span className="font-mono text-[11px] tabular-nums text-white min-w-[92px]">
        {displayTime.toFixed(2)}s / {safeDur.toFixed(1)}s
      </span>

      <input
        type="range"
        min={0}
        max={safeDur}
        step={0.01}
        value={displayTime}
        onChange={(e) => onScrub(Number(e.target.value))}
        aria-label="Timeline scrubber"
        className="ae-slider flex-1"
      />

      <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] rounded-[4px] bg-[#161822] px-1.5 py-0.5 text-[#A7ADBE]">
        {loopMode}
      </span>

      <button
        type="button"
        onClick={onToggleStylePill}
        className={`h-6 px-2 rounded-[5px] text-[11px] cursor-pointer transition-colors ${
          showStylePill ? 'bg-white/12 text-white' : 'bg-[#161822] text-[#8B92A6] hover:text-white'
        }`}
      >
        Style Pill
      </button>
    </div>
  );
}

function AeGroup({
  index,
  title,
  open,
  onToggle,
  children,
}: {
  index: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full h-9 px-3.5 flex items-center justify-between gap-2 text-left hover:bg-[#12141B] transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2">
          <ChevronRight
            className={`h-3.5 w-3.5 text-[#7E8599] transition-transform duration-150 ${
              open ? 'rotate-90 text-white' : ''
            }`}
            strokeWidth={2}
          />
          <span className="font-mono text-[10.5px] text-[#666D82]">{index}</span>
          <span className="font-medium text-[12px] text-[#E6E8F0]">{title}</span>
        </span>
      </button>
      {open && <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 bg-[#090A0E]/60">{children}</div>}
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11.5px]">
        <span className="text-[#8B92A6]">{label}</span>
        <span className="font-mono text-[11px] tabular-nums text-[#E2E5EE]">{format(value)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="ae-slider"
      />
    </div>
  );
}

function ColorSwatchRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex items-center gap-2 rounded-[6px] bg-[#14161E] border border-[#242735] px-2 py-1.5 cursor-pointer hover:border-[#393E54]">
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-4 w-4 rounded-[3px] border-0 bg-transparent p-0 cursor-pointer"
      />
      <div className="min-w-0">
        <div className="text-[10.5px] text-[#8B92A6] leading-tight">{label}</div>
        <div className="font-mono text-[10.5px] text-white uppercase leading-tight">{value}</div>
      </div>
    </label>
  );
}

function SegmentedRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11.5px] text-[#8B92A6] shrink-0">{label}</span>
      <div className="inline-flex rounded-[6px] bg-[#14161E] p-[2px] border border-[#232634]">
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer transition-colors ${
                active ? 'bg-white text-[#0B0C10]' : 'text-[#8B92A6] hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11.5px] text-[#8B92A6]">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`h-[18px] w-[32px] rounded-full p-[2px] transition-colors cursor-pointer ${
          checked ? 'bg-white' : 'bg-[#252836]'
        }`}
      >
        <span
          className={`block h-[14px] w-[14px] rounded-full transition-transform ${
            checked ? 'translate-x-[14px] bg-[#0B0C10]' : 'translate-x-0 bg-[#7E8599]'
          }`}
        />
      </button>
    </div>
  );
}
