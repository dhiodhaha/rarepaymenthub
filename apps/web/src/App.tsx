import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { RareHeroStage } from './components/RareHeroStage';
import {
  BAKED_PRESET,
  CURATED_PALETTES,
  loadTunerConfig,
  saveTunerConfig,
  type RareTunerConfig,
} from './lib/tuner-config';

// Tuner is strictly local-only (import.meta.env.DEV) — stripped from production builds!
const LocalTunerWorkspace = import.meta.env.DEV
  ? lazy(() => import('./components/LocalTunerWorkspace'))
  : null;

function wantsLocalTuner(): boolean {
  if (!import.meta.env.DEV) return false;
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  return path.startsWith('/tuner') || params.get('tuner') === '1';
}

export function App() {
  const [tunerMode, setTunerMode] = useState<boolean>(() => wantsLocalTuner());
  const [config, setConfig] = useState<RareTunerConfig>(() => loadTunerConfig());
  const [playing, setPlaying] = useState(true);
  const [uiTime, setUiTime] = useState(0);

  const timeRef = useRef(1.2);
  const mouseRef = useRef({ x: 0.5, y: 0.5, active: false });
  const configRef = useRef(config);
  configRef.current = config;
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    const onPop = () => setTunerMode(wantsLocalTuner());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let rafId = 0;
    let last = performance.now();
    let uiSyncAcc = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (playingRef.current && configRef.current.loopMode !== 'freeze') {
        timeRef.current += dt * configRef.current.speed;
      }
      uiSyncAcc += dt;
      if (uiSyncAcc >= 0.05) {
        uiSyncAcc = 0;
        setUiTime(timeRef.current);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  function navigate(toTuner: boolean) {
    if (!import.meta.env.DEV) return;
    const nextUrl = toTuner ? '/tuner' : '/';
    if (window.location.pathname !== nextUrl) {
      window.history.pushState({}, '', nextUrl);
    }
    setTunerMode(toTuner);
  }

  function updateConfig(patch: Partial<RareTunerConfig>) {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      saveTunerConfig(next);
      return next;
    });
  }

  function cyclePalette() {
    const idx = CURATED_PALETTES.findIndex((p) => p.id === config.paletteId);
    const next = CURATED_PALETTES[(idx + 1) % CURATED_PALETTES.length]!;
    updateConfig({
      paletteId: next.id,
      coreHighlight: next.coreHighlight,
      coreFill: next.coreFill,
      edgeHalo: next.edgeHalo,
      outerBloom: next.outerBloom,
    });
  }

  if (tunerMode && LocalTunerWorkspace) {
    return (
      <Suspense fallback={<div className="w-screen h-dvh bg-black" />}>
        <LocalTunerWorkspace
          config={config}
          onChange={updateConfig}
          onReset={() => {
            saveTunerConfig(BAKED_PRESET);
            setConfig(BAKED_PRESET);
          }}
          onCyclePalette={cyclePalette}
          onOpenHero={() => navigate(false)}
          timeRef={timeRef}
          mouseRef={mouseRef}
          playing={playing}
          onTogglePlay={() => setPlaying((p) => !p)}
          uiTime={uiTime}
          onScrub={(sec) => {
            timeRef.current = sec;
            setUiTime(sec);
          }}
        />
      </Suspense>
    );
  }

  return (
    <main className="w-screen h-dvh bg-black overflow-hidden">
      <RareHeroStage
        config={config}
        timeRef={timeRef}
        mouseRef={mouseRef}
        showStylePill={false}
        onOpenTuner={import.meta.env.DEV ? () => navigate(true) : undefined}
      />
    </main>
  );
}
