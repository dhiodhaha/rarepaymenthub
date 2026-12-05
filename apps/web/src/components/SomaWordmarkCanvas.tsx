import { useEffect, useRef } from 'react';
import {
  applyLoopCurve,
  hexToRgbNormalized,
  type RareTunerConfig,
} from '../lib/tuner-config';
import { createProgram, FULLSCREEN_VERTEX_SHADER } from '../lib/webgl';

export interface SomaWordmarkCanvasProps {
  config: RareTunerConfig;
  timeRef: React.MutableRefObject<number>;
  mouseRef: React.MutableRefObject<{ x: number; y: number; active: boolean }>;
  className?: string;
}

// Forensically matched to soma-health.co/logo-animation.mp4:
// - Calm rest beat (0%–18%), then a single soft organic frosted-mist lens glides left -> right across the letters
// - Outside the cloud: crisp solid ink with subtle wet-ink rounding
// - Inside the cloud: progressive wide Gaussian defocus + smooth alpha evaporation + fine non-flickering risograph grain
const FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTextTex;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uTime;
uniform vec2 uMouse;
uniform float uMouseActive;
uniform int uMouseMode;
uniform float uMouseStrength;
uniform float uMouseRadius;

uniform float uInkBleedBlur;
uniform float uInkThreshold;
uniform float uGrainDissolve;
uniform float uGrainTransparency;
uniform float uGrainSize;
uniform float uOpacity;
uniform float uDissolveSpeed;
uniform float uWordmarkGlow;
uniform float uWordmarkDepth;
uniform vec3 uHaloTint;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 4; i++) {
    v += a * noise2D(p);
    p = p * 2.03 + vec2(13.7, 29.1);
    a *= 0.48;
  }
  return v;
}

// 24-tap multi-ring Gaussian blur for true silky optical defocus (zero ringing/stepping)
float gaussianSample(vec2 uv, vec2 radius) {
  float acc = texture(uTextTex, uv).a * 0.16;
  for (int i = 0; i < 12; i++) {
    float ang = float(i) * 0.5235987756;
    vec2 dir = vec2(cos(ang), sin(ang));
    acc += texture(uTextTex, uv + dir * radius * 0.35).a * (0.32 / 12.0);
    acc += texture(uTextTex, uv + dir * radius * 0.70).a * (0.30 / 12.0);
    acc += texture(uTextTex, uv + dir * radius * 1.05).a * (0.22 / 12.0);
  }
  return acc;
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  // 1. Mathematically seamless periodic Soma sweep:
  //    - Closed-circle noise (cos/sin of 2*PI*cycle) -> identical at cycle=0 and cycle=1 (zero pop!)
  //    - Smooth fade-in/out envelope -> sweepField is strictly 0.0 at both loop endpoints
  float cycle = fract(uPhase * max(uDissolveSpeed, 0.1));
  float tau = cycle * 6.28318530718;
  float sweepEnvelope = smoothstep(0.0, 0.14, cycle) * smoothstep(1.0, 0.86, cycle);

  float sweepX = mix(-0.48, 1.48, cycle);
  float sweepY = 0.50 + sin(tau) * 0.22;

  // Periodic closed-loop cloud distortion (never jumps at seam!)
  vec2 periodicOffset = vec2(cos(tau), sin(tau)) * 0.65;
  float cloudShape = fbm(vec2(uv.x * 3.0, uv.y * 2.4) + periodicOffset);
  vec2 dCloud = vec2((uv.x - sweepX) * 1.05, (uv.y - sweepY) * 0.72);
  float distCloud = length(dCloud) + (cloudShape - 0.5) * 0.26;

  float trailX = sweepX - 0.26;
  float trailY = 0.50 - sin(tau) * 0.20;
  float distTrail = length(vec2((uv.x - trailX) * 1.3, (uv.y - trailY) * 0.85)) + (cloudShape - 0.5) * 0.20;

  float primaryPocket = exp(-pow(max(distCloud, 0.0) / 0.22, 2.2));
  float trailPocket = exp(-pow(max(distTrail, 0.0) / 0.16, 2.2)) * 0.45;
  float sweepField = clamp(primaryPocket + trailPocket, 0.0, 1.0) * sweepEnvelope;

  // Mouse cursor acts as a live frosted lens when hovering over the wordmark
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  vec2 m = vec2((uMouse.x - 0.5) * aspect, uMouse.y - 0.5);
  float mDist = length(p - m);
  float mLens = exp(-pow(mDist / max(uMouseRadius * 0.95, 0.10), 2.0)) * uMouseStrength * uMouseActive;
  float cursorPocket = (uMouseMode == 0 || uMouseMode == 3) ? mLens * 0.95 : mLens * 0.30;

  float dissolve = clamp((sweepField + cursorPocket) * uGrainDissolve, 0.0, 1.25);

  // 2. Non-flickering ultra-fine charcoal/risograph paper grain + periodic mist (zero seam jump!)
  vec2 paperCoord = gl_FragCoord.xy / max(uGrainSize * 1.15, 0.55);
  float paperGrain = hash21(floor(paperCoord) + vec2(0.37, 0.71));
  float softMist = noise2D(vec2(uv.x * aspect, uv.y) * 34.0 + periodicOffset * 1.8);

  // Subtle organic mist scatter proportional to local defocus
  vec2 scatter = (vec2(paperGrain, softMist) - 0.5) * vec2(0.010 / aspect, 0.016) * pow(dissolve, 1.25);
  vec2 sampleUv = clamp(uv + scatter, 0.001, 0.999);

  // 3. Sharp ink-bleed base vs wide Gaussian optical defocus inside the sweeping cloud
  float inkBaseBlur = 0.002 + uInkBleedBlur * 0.009;
  float sharpSample = gaussianSample(uv, vec2(inkBaseBlur / aspect, inkBaseBlur * 1.15));
  float crispInk = smoothstep(uInkThreshold - 0.045, uInkThreshold + 0.045, sharpSample);

  float cloudBlur = inkBaseBlur + dissolve * 0.056;
  float defocused = gaussianSample(sampleUv, vec2(cloudBlur / aspect, cloudBlur * 1.25));

  // Inside the cloud: edges feather organically with risograph micro-grain and evaporate smoothly into translucent air
  float ditheredMist = clamp(defocused + (paperGrain - 0.5) * 0.24 * dissolve, 0.0, 1.0);
  float mistAlpha = smoothstep(0.04, 0.88, ditheredMist);
  float evaporate = mix(1.0, 0.12 + 0.55 * (1.0 - clamp(dissolve, 0.0, 1.0)), uGrainTransparency);
  float dissolvedAlpha = mistAlpha * evaporate;

  // Smooth blend between crisp solid ink (outside cloud) and airy evaporating mist (inside cloud)
  float pocketMix = smoothstep(0.06, 0.78, dissolve);
  float glyphAlpha = mix(crispInk, dissolvedAlpha, pocketMix);

  // 4. Subtle 3D inner depth relief across glyph strokes
  float eps = 0.006;
  float bUp = texture(uTextTex, clamp(uv + vec2(0.0, eps), 0.001, 0.999)).a;
  float bDn = texture(uTextTex, clamp(uv - vec2(0.0, eps), 0.001, 0.999)).a;
  float bevel = clamp((bDn - bUp) * 1.6, -1.0, 1.0);
  float verticalGrad = mix(0.84, 1.04, smoothstep(0.18, 0.85, uv.y));
  vec3 glyphColor = vec3(1.0) * mix(1.0, verticalGrad + bevel * 0.18, uWordmarkDepth);
  glyphColor += uHaloTint * max(bevel, 0.0) * 0.18 * uWordmarkDepth;

  // 5. Optical Wordmark Glow
  float glowSpread = 0.032 + uWordmarkGlow * 0.048;
  float bloom = uWordmarkGlow > 0.001
    ? gaussianSample(uv, vec2(glowSpread / aspect, glowSpread * 1.25))
    : 0.0;
  vec3 glowColor = mix(vec3(1.0), uHaloTint * 1.25 + vec3(0.35), 0.42);
  float glowAlpha = pow(clamp(bloom, 0.0, 1.0), 1.35) * uWordmarkGlow * 0.72 * (1.0 - pocketMix * 0.45);

  float finalAlpha = clamp(max(glyphAlpha, glowAlpha) * uOpacity, 0.0, 1.0);
  vec3 finalColor = mix(glowColor, glyphColor, clamp(glyphAlpha / max(finalAlpha, 0.001), 0.0, 1.0));

  outColor = vec4(clamp(finalColor, 0.0, 1.0), finalAlpha);
}
`;

export function SomaWordmarkCanvas({
  config,
  timeRef,
  mouseRef,
  className,
}: SomaWordmarkCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return;

    const program = createProgram(gl, FULLSCREEN_VERTEX_SHADER, FRAGMENT_SHADER);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const offscreen = document.createElement('canvas');
    offscreen.width = 1600;
    offscreen.height = 460;
    const offCtx = offscreen.getContext('2d')!;

    let lastStaticKey = '';
    let fontReadyEpoch = 0;
    document.fonts?.ready.then(() => {
      fontReadyEpoch += 1;
    });

    const drawKineticWordmark = (
      text: string,
      phase: number,
      amp: number,
      freq: number,
      tracking: number,
    ) => {
      const staticKey = `${text}|${tracking.toFixed(4)}|${fontReadyEpoch}`;
      if (amp <= 0.0005 && staticKey === lastStaticKey) {
        return;
      }
      lastStaticKey = amp <= 0.0005 ? staticKey : '';

      const chars = Array.from(text.trim() || 'rare');
      const W = offscreen.width;
      const H = offscreen.height;
      offCtx.clearRect(0, 0, W, H);

      const fontSize = 310;
      offCtx.font = `600 ${fontSize}px "Plus Jakarta Sans", "Inter", sans-serif`;
      offCtx.textBaseline = 'alphabetic';
      offCtx.fillStyle = '#ffffff';

      const baseWidths = chars.map((ch) => Math.max(24, offCtx.measureText(ch).width));
      const rawScales = chars.map((_, idx) => {
        const wave = Math.sin(phase * Math.PI * 2 * freq - idx * 1.25);
        return Math.max(0.72, 1.0 + wave * amp);
      });
      const avgScale = rawScales.reduce((a, b) => a + b, 0) / Math.max(rawScales.length, 1);
      const scales = rawScales.map((s) => s / avgScale);

      const letterTracking = fontSize * tracking;
      const scaledWidths = baseWidths.map((w, i) => w * scales[i]!);
      const rawTotal =
        scaledWidths.reduce((a, b) => a + b, 0) + letterTracking * Math.max(0, chars.length - 1);
      const maxTotal = W * 0.86;
      const fitScale = rawTotal > maxTotal ? maxTotal / rawTotal : 1;

      let cursorX = (W - rawTotal * fitScale) / 2;
      const baselineY = H * 0.74;

      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i]!;
        const xScale = scales[i]! * fitScale;
        offCtx.save();
        offCtx.translate(cursorX, baselineY);
        offCtx.scale(xScale, fitScale);
        offCtx.fillText(ch, 0, 0);
        offCtx.restore();
        cursorX += (scaledWidths[i]! + letterTracking) * fitScale;
      }

      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, offscreen);
    };

    const loc = {
      tex: gl.getUniformLocation(program, 'uTextTex'),
      res: gl.getUniformLocation(program, 'uResolution'),
      phase: gl.getUniformLocation(program, 'uPhase'),
      time: gl.getUniformLocation(program, 'uTime'),
      mouse: gl.getUniformLocation(program, 'uMouse'),
      mouseActive: gl.getUniformLocation(program, 'uMouseActive'),
      mouseMode: gl.getUniformLocation(program, 'uMouseMode'),
      mouseStrength: gl.getUniformLocation(program, 'uMouseStrength'),
      mouseRadius: gl.getUniformLocation(program, 'uMouseRadius'),
      inkBleedBlur: gl.getUniformLocation(program, 'uInkBleedBlur'),
      inkThreshold: gl.getUniformLocation(program, 'uInkThreshold'),
      grainDissolve: gl.getUniformLocation(program, 'uGrainDissolve'),
      grainTransparency: gl.getUniformLocation(program, 'uGrainTransparency'),
      grainSize: gl.getUniformLocation(program, 'uGrainSize'),
      opacity: gl.getUniformLocation(program, 'uOpacity'),
      dissolveSpeed: gl.getUniformLocation(program, 'uDissolveSpeed'),
      wordmarkGlow: gl.getUniformLocation(program, 'uWordmarkGlow'),
      wordmarkDepth: gl.getUniformLocation(program, 'uWordmarkDepth'),
      haloTint: gl.getUniformLocation(program, 'uHaloTint'),
    };

    const smoothMouse = { x: 0.5, y: 0.5, active: 0 };
    const curHalo = hexToRgbNormalized(configRef.current.edgeHalo);

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    let rafId = 0;
    const render = () => {
      const c = configRef.current;
      const rawPhase = c.loopDuration > 0 ? timeRef.current / c.loopDuration : 0;
      const phase = applyLoopCurve(rawPhase, c.loopMode, c.easingMode);
      // In "loop" mode, drive width-wave with continuous unbounded phase so non-integer frequencies (e.g. 0.75) NEVER snap at the loop seam!
      const wavePhase = c.loopMode === 'loop' && c.easingMode === 'sine' ? rawPhase : phase;

      drawKineticWordmark(
        c.wordmarkText,
        wavePhase,
        c.widthWaveAmp,
        c.widthWaveFreq,
        c.wordmarkTracking,
      );

      const tHalo = hexToRgbNormalized(c.edgeHalo);
      for (let i = 0; i < 3; i++) {
        curHalo[i]! += (tHalo[i]! - curHalo[i]!) * 0.1;
      }

      const rect = canvas.getBoundingClientRect();
      const localMouseX =
        rect.width > 0 ? (mouseRef.current.x * window.innerWidth - rect.left) / rect.width : 0.5;
      const localMouseY =
        rect.height > 0 ? (mouseRef.current.y * window.innerHeight - rect.top) / rect.height : 0.5;

      const damp = Math.max(0.02, Math.min(0.4, c.mouseDamping));
      const targetActive = c.mouseEnabled && mouseRef.current.active ? 1 : 0;
      smoothMouse.x += (localMouseX - smoothMouse.x) * damp;
      smoothMouse.y += (localMouseY - smoothMouse.y) * damp;
      smoothMouse.active += (targetActive - smoothMouse.active) * 0.08;

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc.tex, 0);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
      gl.uniform1f(loc.phase, wavePhase);
      gl.uniform1f(loc.time, timeRef.current);
      gl.uniform2f(loc.mouse, smoothMouse.x, 1.0 - smoothMouse.y);
      gl.uniform1f(loc.mouseActive, smoothMouse.active);
      gl.uniform1i(
        loc.mouseMode,
        c.mouseMode === 'light'
          ? 1
          : c.mouseMode === 'warp'
            ? 2
            : c.mouseMode === 'dissolve'
              ? 3
              : 0,
      );
      gl.uniform1f(loc.mouseStrength, c.mouseStrength);
      gl.uniform1f(loc.mouseRadius, c.mouseRadius);
      gl.uniform1f(loc.inkBleedBlur, c.inkBleedBlur);
      gl.uniform1f(loc.inkThreshold, c.inkThreshold);
      gl.uniform1f(loc.grainDissolve, c.grainDissolve);
      gl.uniform1f(loc.grainTransparency, c.grainTransparency);
      gl.uniform1f(loc.grainSize, c.grainSize);
      gl.uniform1f(loc.opacity, c.wordmarkOpacity);
      gl.uniform1f(loc.dissolveSpeed, c.dissolveSpeed);
      gl.uniform1f(loc.wordmarkGlow, c.wordmarkGlow);
      gl.uniform1f(loc.wordmarkDepth, c.wordmarkDepth);
      gl.uniform3fv(loc.haloTint, curHalo);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      gl.deleteTexture(tex);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
  }, [mouseRef, timeRef]);

  return <canvas ref={canvasRef} className={className} aria-label={config.wordmarkText} />;
}
