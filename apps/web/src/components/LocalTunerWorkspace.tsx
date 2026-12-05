import { useState, type MutableRefObject } from 'react';
import type { RareTunerConfig } from '../lib/tuner-config';
import { RareHeroStage } from './RareHeroStage';
import { TransportBar, TunerInspector } from './TunerInspector';

export interface LocalTunerWorkspaceProps {
  config: RareTunerConfig;
  onChange: (patch: Partial<RareTunerConfig>) => void;
  onReset: () => void;
  onCyclePalette: () => void;
  onOpenHero: () => void;
  timeRef: MutableRefObject<number>;
  mouseRef: MutableRefObject<{ x: number; y: number; active: boolean }>;
  playing: boolean;
  onTogglePlay: () => void;
  uiTime: number;
  onScrub: (sec: number) => void;
}

export default function LocalTunerWorkspace({
  config,
  onChange,
  onReset,
  onCyclePalette,
  onOpenHero,
  timeRef,
  mouseRef,
  playing,
  onTogglePlay,
  uiTime,
  onScrub,
}: LocalTunerWorkspaceProps) {
  const [showStylePill, setShowStylePill] = useState(true);

  return (
    <div className="w-screen h-dvh bg-black flex overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex-1 min-h-0 relative">
          <RareHeroStage
            config={config}
            timeRef={timeRef}
            mouseRef={mouseRef}
            showStylePill={showStylePill}
            onCyclePalette={onCyclePalette}
          />
        </div>
        <TransportBar
          playing={playing}
          onTogglePlay={onTogglePlay}
          currentTime={uiTime}
          duration={config.loopDuration}
          onScrub={onScrub}
          loopMode={config.loopMode}
          showStylePill={showStylePill}
          onToggleStylePill={() => setShowStylePill((v) => !v)}
        />
      </div>

      <TunerInspector
        config={config}
        onChange={onChange}
        onReset={onReset}
        onOpenHero={onOpenHero}
      />
    </div>
  );
}
