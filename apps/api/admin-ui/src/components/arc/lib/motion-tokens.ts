export const motionTokens = {
  duration: {
    instant: 0.09,
    fast: 0.15,
    standard: 0.22,
  },
  ease: {
    standard: [0.2, 0, 0, 1] as const,
    enter: [0.19, 1, 0.22, 1] as const,
  },
  blur: {
    subtle: 2,
    soft: 4,
  },
  spring: {
    snappy: { type: 'spring' as const, stiffness: 520, damping: 36, mass: 0.8 },
    smooth: { type: 'spring' as const, stiffness: 380, damping: 38, mass: 0.9 },
    morph: { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.85 },
  },
};
