import { Trash2 } from 'lucide-react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type AnimationPlaybackControls,
  type MotionValue,
  type TargetAndTransition,
} from 'motion/react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { motionTokens } from '../lib/motion-tokens';
import styles from './hold-to-confirm.module.css';

export interface HoldToConfirmProps
  extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    | 'children'
    | 'onClick'
    | 'onDrag'
    | 'onDragEnd'
    | 'onDragStart'
    | 'onAnimationStart'
    | 'onAnimationEnd'
  > {
  label: string;
  confirmedLabel?: string;
  onConfirm: () => void;
  duration?: number;
  icon?: ReactNode;
  tone?: 'accent' | 'danger' | 'neutral';
  confirmed?: boolean;
  onHoldChange?: (holding: boolean) => void;
}

const enter = [...motionTokens.ease.enter] as [number, number, number, number];
const standard = [...motionTokens.ease.standard] as [number, number, number, number];
const rest: TargetAndTransition = { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' };
const textIn: TargetAndTransition = {
  opacity: 0,
  y: '0.3em',
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  y: '-0.3em',
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: { duration: motionTokens.duration.fast, ease: standard },
};
const iconIn: TargetAndTransition = {
  opacity: 0,
  scale: 0.6,
  filter: `blur(${motionTokens.blur.subtle}px)`,
};
const iconOut: TargetAndTransition = {
  ...iconIn,
  transition: { duration: motionTokens.duration.fast, ease: standard },
};
const fadeIn: TargetAndTransition = { opacity: 0 };
const fadeOut: TargetAndTransition = {
  opacity: 0,
  transition: { duration: motionTokens.duration.instant },
};
const iconEnter = {
  ...motionTokens.spring.snappy,
  opacity: { duration: motionTokens.duration.fast, ease: enter },
  filter: { duration: motionTokens.duration.fast, ease: enter },
};

function DrawnCheck({ reduced }: { reduced: boolean }) {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <motion.path
        d="M4 12.5l5 5L20 6.5"
        initial={reduced ? false : { pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{
          pathLength: { duration: 0.32, ease: enter, delay: 0.08 },
          opacity: { duration: 0.05, delay: 0.08 },
        }}
      />
    </svg>
  );
}

type FaceProps = {
  icon: ReactNode;
  text: string;
  done: boolean;
  width: MotionValue<number | 'auto'>;
  reduced: boolean;
  measure?: (node: HTMLSpanElement | null) => void;
};

function Face({ icon, text, done, width, reduced, measure }: FaceProps) {
  return (
    <span className={styles.face}>
      <span className={styles.iconSlot}>
        <AnimatePresence initial={false}>
          <motion.span
            key={done ? 'done' : 'idle'}
            className={styles.iconPhase}
            initial={reduced ? fadeIn : iconIn}
            animate={rest}
            exit={reduced ? fadeOut : iconOut}
            transition={reduced ? { duration: motionTokens.duration.fast } : iconEnter}
          >
            {done ? <DrawnCheck reduced={reduced} /> : icon}
          </motion.span>
        </AnimatePresence>
      </span>
      <motion.span className={styles.labelFrame} style={{ width }}>
        {measure && (
          <span ref={measure} className={styles.measure}>
            {text}
          </span>
        )}
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={text}
            className={styles.label}
            initial={reduced ? fadeIn : textIn}
            animate={rest}
            exit={reduced ? fadeOut : textOut}
            transition={{
              duration: reduced ? motionTokens.duration.fast : motionTokens.duration.standard,
              ease: enter,
            }}
          >
            {text}
          </motion.span>
        </AnimatePresence>
      </motion.span>
    </span>
  );
}

function useLabelWidth(reduced: boolean) {
  const width = useMotionValue<number | 'auto'>('auto');
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return;
    let lastText: string | null = null;
    let sizing: AnimationPlaybackControls | null = null;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.borderBoxSize?.[0]?.inlineSize ?? node.offsetWidth;
      const text = node.textContent;
      const morph =
        lastText !== null && lastText !== text && !reduced && typeof width.get() === 'number';
      lastText = text;
      sizing?.stop();
      if (morph) sizing = animate(width, next, motionTokens.spring.morph);
      else width.jump(next);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      sizing?.stop();
    };
  }, [node, reduced, width]);
  return [width, setNode] as const;
}

export function HoldToConfirm({
  label,
  confirmedLabel = 'Done',
  onConfirm,
  duration = 1100,
  icon = <Trash2 strokeWidth={1.75} />,
  tone = 'danger',
  confirmed,
  onHoldChange,
  className,
  disabled,
  ...props
}: HoldToConfirmProps) {
  const reduced = useReducedMotion() ?? false;
  const hintId = useId();
  const [ownDone, setOwnDone] = useState(false);
  const done = confirmed ?? ownDone;
  const [holding, setHolding] = useState(false);
  const progress = useMotionValue(0);
  const scale = useMotionValue(1);
  const clipPath = useTransform(
    progress,
    (value) => `inset(0 ${((1 - Math.min(1, Math.max(0, value))) * 100).toFixed(3)}% 0 0)`,
  );
  const [width, measure] = useLabelWidth(reduced);
  const source = useRef<'pointer' | 'key' | null>(null);
  const pointerType = useRef('mouse');
  const fill = useRef<AnimationPlaybackControls | null>(null);
  const press = useRef<AnimationPlaybackControls | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const text = done ? confirmedLabel : label;
  const seconds = (duration / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 });

  function pressTo(pressed: boolean) {
    press.current?.stop();
    if (reduced) {
      scale.jump(1);
      return;
    }
    const depth = (button.current?.offsetWidth ?? 0) > 220 ? 0.985 : 0.97;
    press.current = animate(scale, pressed ? depth : 1, motionTokens.spring.snappy);
  }

  function rewind() {
    fill.current?.stop();
    if (reduced) progress.jump(0);
    else fill.current = animate(progress, 0, { ...motionTokens.spring.smooth, velocity: 0 });
  }

  function stopHolding() {
    source.current = null;
    setHolding(false);
    onHoldChange?.(false);
    pressTo(false);
  }

  function complete() {
    if (!source.current) return;
    stopHolding();
    if (pointerType.current === 'touch') navigator.vibrate?.(12);
    setOwnDone(true);
    onConfirm();
  }

  function begin(from: 'pointer' | 'key') {
    if (done || disabled || source.current) return;
    source.current = from;
    setHolding(true);
    onHoldChange?.(true);
    pressTo(true);
    fill.current?.stop();
    fill.current = animate(progress, 1, {
      duration: ((1 - progress.get()) * duration) / 1000,
      ease: 'linear',
      onComplete: complete,
    });
  }

  function release() {
    if (!source.current) return;
    stopHolding();
    rewind();
  }

  useEffect(() => {
    if (done && progress.get() < 1 && !source.current) {
      fill.current?.stop();
      if (reduced) progress.jump(1);
      else fill.current = animate(progress, 1, motionTokens.spring.smooth);
    }
    if (!done && progress.get() > 0 && !source.current) {
      fill.current?.stop();
      if (reduced) progress.jump(0);
      else fill.current = animate(progress, 0, { ...motionTokens.spring.smooth, velocity: 0 });
    }
  }, [done, progress, reduced]);

  useEffect(
    () => () => {
      fill.current?.stop();
      press.current?.stop();
    },
    [],
  );

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    pointerType.current = event.pointerType;
    event.currentTarget.setPointerCapture(event.pointerId);
    begin('pointer');
  }

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    if (source.current !== 'pointer') return;
    const box = event.currentTarget.getBoundingClientRect();
    const slack = 24;
    if (
      event.clientX < box.left - slack ||
      event.clientX > box.right + slack ||
      event.clientY < box.top - slack ||
      event.clientY > box.bottom + slack
    ) {
      release();
    }
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) begin('key');
  }

  function onKeyUp(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (source.current === 'key') release();
  }

  return (
    <>
      <motion.button
        {...props}
        ref={button}
        type="button"
        className={[styles.button, className].filter(Boolean).join(' ')}
        data-tone={tone}
        data-state={done ? 'done' : holding ? 'holding' : 'idle'}
        disabled={disabled}
        aria-disabled={done || undefined}
        aria-label={text}
        aria-describedby={done ? undefined : hintId}
        style={{ scale }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={release}
        onContextMenu={(event) => event.preventDefault()}
      >
        <Face icon={icon} text={text} done={done} width={width} reduced={reduced} measure={measure} />
        <motion.span className={styles.fill} style={{ clipPath }} aria-hidden="true">
          <Face icon={icon} text={text} done={done} width={width} reduced={reduced} />
        </motion.span>
      </motion.button>
      <span id={hintId} className={styles.srOnly}>
        {`Press and hold for ${seconds} seconds to confirm.`}
      </span>
      <span className={styles.srOnly} role="status">
        {done ? confirmedLabel : ''}
      </span>
    </>
  );
}

export default HoldToConfirm;
