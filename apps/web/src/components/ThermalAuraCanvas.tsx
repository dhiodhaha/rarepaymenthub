import { useEffect, useRef } from 'react';
import { hexToRgbNormalized, type RareTunerConfig } from '../lib/tuner-config';
import { createProgram, FULLSCREEN_VERTEX_SHADER } from '../lib/webgl';

export interface ThermalAuraCanvasProps {
  config: RareTunerConfig;
  timeRef: React.MutableRefObject<number>;
  mouseRef: React.MutableRefObject<{ x: number; y: number; active: boolean }>;
  className?: string;
}

// Volumetric domain-warped fBm thermal silk field with 3D normal lighting & optical chromatic dispersion.
const FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uMouse;
uniform float uMouseActive;
uniform int uMouseMode; // 0=combined, 1=light, 2=warp, 3=dissolve
uniform float uMouseStrength;
uniform float uMouseRadius;

uniform vec3 uCoreHighlight;
uniform vec3 uCoreFill;
uniform vec3 uEdgeHalo;
uniform vec3 uOuterBloom;
uniform float uGlowIntensity;
uniform float uAuraScale;
uniform float uDepthRelief;
uniform float uChromaticSpread;
uniform float uVignette;
uniform float uFilmGrain;
uniform float uWarpStrength;
uniform float uFlowComplexity;
uniform float uAuraOffsetY;
uniform float uAuraFlowSpeed;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

const mat2 ROT = mat2(0.80, -0.60, 0.60, 0.80);

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = ROT * p * 2.02 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

// Sculptural thermal height field: creates organic silk-like luminous ribbons emerging out of deep #000 obsidian space
float thermalHeight(vec2 p, float t, vec2 mPos, float mActive) {
  vec2 q = p * (1.35 / max(uAuraScale, 0.35)) * uFlowComplexity;

  if (uMouseMode == 0 || uMouseMode == 2) {
    vec2 diff = p - mPos;
    float d = length(diff);
    float push = exp(-pow(d / max(uMouseRadius * 1.25, 0.12), 2.0)) * uMouseStrength * mActive;
    q -= diff * push * 0.65;
  }

  vec2 w1 = vec2(
    fbm(q + vec2(t * 0.14, -t * 0.09)),
    fbm(q + vec2(-t * 0.11, t * 0.13) + vec2(4.2, 1.9))
  );

  vec2 w2 = vec2(
    fbm(q + uWarpStrength * 1.45 * w1 + vec2(t * 0.08, 2.8)),
    fbm(q + uWarpStrength * 1.45 * w1 + vec2(-3.1, -t * 0.10))
  );

  float field = fbm(q + uWarpStrength * 1.15 * w2);

  // Tight sculptural focus envelope so ~60% of the canvas stays deep moody #000000
  vec2 focused = vec2(p.x * 1.05, (p.y - uAuraOffsetY - 0.08) * 1.32);
  float env = exp(-dot(focused, focused) * (2.65 / max(uAuraScale, 0.45)));

  // Sharp sculptural silk ridges (creates dramatic luminous veins + dark shadowed valleys even in the core)
  float ridge = 1.0 - abs(field * 2.0 - 1.0);
  ridge = pow(clamp(ridge, 0.0, 1.0), 2.2);
  float fineFold = 1.0 - abs(fbm(q * 2.1 + w2 * 1.35) * 2.0 - 1.0);

  float rawH = (field * 0.28 + ridge * 0.62 + fineFold * 0.24) * env * 1.24;
  return rawH / (1.0 + rawH * 0.28);
}

vec3 shadeThermal(float h, float spec, float rimLight, float spotlight) {
  vec3 col = vec3(0.0);

  // 1. Deep volumetric sapphire/indigo abyss emerging smoothly from true #000000
  float bloomBand = smoothstep(0.04, 0.34, h);
  col += uOuterBloom * bloomBand * 1.2;

  // 2. Electric chromatic halo strictly hugging the luminous ridge edges
  float haloBand = smoothstep(0.16, 0.44, h) * (1.0 - smoothstep(0.45, 0.72, h));
  col += uEdgeHalo * (haloBand * 1.7 + rimLight * 0.9);

  // 3. Rich saturated molten core along the sculpted veins (never flat/clamped)
  float coreBand = smoothstep(0.38, 0.66, h);
  float coreShade = 0.68 + 0.45 * smoothstep(0.42, 0.88, h);
  col = mix(col, uCoreFill * coreShade * 1.15, coreBand);

  // 4. Razor-sharp incandescent crest highlight + 3D specular fold sheen
  float crest = smoothstep(0.68, 0.94, h) * 0.72 + spec * uDepthRelief * 0.85;
  col += uCoreHighlight * clamp(crest, 0.0, 0.92) * 0.62;

  return col * uGlowIntensity * (1.0 + spotlight * 0.42);
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 mPos = (uMouse - 0.5) * vec2(aspect, 1.0);
  float t = uTime * uAuraFlowSpeed;

  // Optical chromatic dispersion along the fluid gradient
  float disp = 0.008 * uChromaticSpread;
  float hC = thermalHeight(p, t, mPos, uMouseActive);
  float hR = thermalHeight(p + vec2(disp, disp * 0.4), t, mPos, uMouseActive);
  float hB = thermalHeight(p - vec2(disp, disp * 0.4), t, mPos, uMouseActive);

  // Surface normal via finite differences -> real 3D sculptural relief & moving light!
  float eps = 0.014;
  float hX = thermalHeight(p + vec2(eps, 0.0), t, mPos, uMouseActive);
  float hY = thermalHeight(p + vec2(0.0, eps), t, mPos, uMouseActive);
  vec3 normal = normalize(vec3((hC - hX) * 5.2 * uDepthRelief, (hC - hY) * 5.2 * uDepthRelief, 1.0));

  // Dynamic light direction subtly follows cursor when mouse reactivity is enabled
  vec2 lightXy = mix(
    vec2(sin(t * 0.35) * 0.45, cos(t * 0.28) * 0.35 + 0.2),
    mPos * 1.1,
    (uMouseMode == 0 || uMouseMode == 1) ? uMouseActive * clamp(uMouseStrength, 0.0, 1.0) : 0.0
  );
  vec3 lightDir = normalize(vec3(lightXy, 0.72));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfVec = normalize(lightDir + viewDir);

  float diffuse = max(dot(normal, lightDir), 0.0);
  float spec = pow(max(dot(normal, halfVec), 0.0), 18.0) * smoothstep(0.28, 0.75, hC);
  float rimLight = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.2) * smoothstep(0.15, 0.65, hC);

  float cursorDist = length(p - mPos);
  float spotlight =
    (uMouseMode == 0 || uMouseMode == 1)
      ? exp(-pow(cursorDist / max(uMouseRadius, 0.1), 2.0)) * uMouseStrength * uMouseActive
      : 0.0;

  // Separate R / G / B thermal channels for crisp optical chromatic fringe
  vec3 colR = shadeThermal(hR, spec, rimLight, spotlight);
  vec3 colG = shadeThermal(hC, spec, rimLight, spotlight);
  vec3 colB = shadeThermal(hB, spec, rimLight, spotlight);
  vec3 col = vec3(colR.r, colG.g, colB.b);

  // Subtle sculptural shading from diffuse light so folds feel deep and physical
  col *= mix(1.0, 0.72 + diffuse * 0.48, uDepthRelief * 0.75);

  // Cinematic obsidian vignette so outer edges & bottom ground cleanly into true #000000
  float vigDist = length((vUv - vec2(0.5, 0.56)) * vec2(1.22, 1.18));
  float vig = 1.0 - smoothstep(0.24, 0.82, vigDist) * max(uVignette, 0.35);
  col *= vig;

  // Preserve rich saturation while rolling off bright highlights smoothly
  col = pow(max(col, 0.0), vec3(1.12));
  col = col / (1.0 + col * 0.42);

  // Subtle organic photographic grain
  float grain = (hash21(gl_FragCoord.xy + fract(uTime * 19.0) * 173.0) - 0.5) * uFilmGrain;
  col = clamp(col + grain, 0.0, 1.0);

  outColor = vec4(col, 1.0);
}
`;

export function ThermalAuraCanvas({
  config,
  timeRef,
  mouseRef,
  className,
}: ThermalAuraCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return;

    const program = createProgram(gl, FULLSCREEN_VERTEX_SHADER, FRAGMENT_SHADER);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const loc = {
      res: gl.getUniformLocation(program, 'uResolution'),
      time: gl.getUniformLocation(program, 'uTime'),
      mouse: gl.getUniformLocation(program, 'uMouse'),
      mouseActive: gl.getUniformLocation(program, 'uMouseActive'),
      mouseMode: gl.getUniformLocation(program, 'uMouseMode'),
      mouseStrength: gl.getUniformLocation(program, 'uMouseStrength'),
      mouseRadius: gl.getUniformLocation(program, 'uMouseRadius'),
      coreHighlight: gl.getUniformLocation(program, 'uCoreHighlight'),
      coreFill: gl.getUniformLocation(program, 'uCoreFill'),
      edgeHalo: gl.getUniformLocation(program, 'uEdgeHalo'),
      outerBloom: gl.getUniformLocation(program, 'uOuterBloom'),
      glowIntensity: gl.getUniformLocation(program, 'uGlowIntensity'),
      auraScale: gl.getUniformLocation(program, 'uAuraScale'),
      depthRelief: gl.getUniformLocation(program, 'uDepthRelief'),
      chromaticSpread: gl.getUniformLocation(program, 'uChromaticSpread'),
      vignette: gl.getUniformLocation(program, 'uVignette'),
      filmGrain: gl.getUniformLocation(program, 'uFilmGrain'),
      warpStrength: gl.getUniformLocation(program, 'uWarpStrength'),
      flowComplexity: gl.getUniformLocation(program, 'uFlowComplexity'),
      auraOffsetY: gl.getUniformLocation(program, 'uAuraOffsetY'),
      auraFlowSpeed: gl.getUniformLocation(program, 'uAuraFlowSpeed'),
    };

    const curColors = {
      hl: hexToRgbNormalized(configRef.current.coreHighlight),
      fill: hexToRgbNormalized(configRef.current.coreFill),
      halo: hexToRgbNormalized(configRef.current.edgeHalo),
      bloom: hexToRgbNormalized(configRef.current.outerBloom),
    };
    const smoothMouse = { x: 0.5, y: 0.5, active: 0 };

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
      const damp = Math.max(0.02, Math.min(0.4, c.mouseDamping));
      const targetActive = c.mouseEnabled && mouseRef.current.active ? 1 : 0;
      smoothMouse.x += (mouseRef.current.x - smoothMouse.x) * damp;
      smoothMouse.y += (mouseRef.current.y - smoothMouse.y) * damp;
      smoothMouse.active += (targetActive - smoothMouse.active) * 0.08;

      const tHl = hexToRgbNormalized(c.coreHighlight);
      const tFill = hexToRgbNormalized(c.coreFill);
      const tHalo = hexToRgbNormalized(c.edgeHalo);
      const tBloom = hexToRgbNormalized(c.outerBloom);
      for (let i = 0; i < 3; i++) {
        curColors.hl[i]! += (tHl[i]! - curColors.hl[i]!) * 0.1;
        curColors.fill[i]! += (tFill[i]! - curColors.fill[i]!) * 0.1;
        curColors.halo[i]! += (tHalo[i]! - curColors.halo[i]!) * 0.1;
        curColors.bloom[i]! += (tBloom[i]! - curColors.bloom[i]!) * 0.1;
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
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
      gl.uniform3fv(loc.coreHighlight, curColors.hl);
      gl.uniform3fv(loc.coreFill, curColors.fill);
      gl.uniform3fv(loc.edgeHalo, curColors.halo);
      gl.uniform3fv(loc.outerBloom, curColors.bloom);
      gl.uniform1f(loc.glowIntensity, c.glowIntensity);
      gl.uniform1f(loc.auraScale, c.auraScale);
      gl.uniform1f(loc.depthRelief, c.depthRelief);
      gl.uniform1f(loc.chromaticSpread, c.chromaticSpread);
      gl.uniform1f(loc.vignette, c.vignette);
      gl.uniform1f(loc.filmGrain, c.filmGrain);
      gl.uniform1f(loc.warpStrength, c.warpStrength);
      gl.uniform1f(loc.flowComplexity, c.flowComplexity);
      gl.uniform1f(loc.auraOffsetY, c.auraOffsetY);
      gl.uniform1f(loc.auraFlowSpeed, c.auraFlowSpeed);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
  }, [mouseRef, timeRef]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
