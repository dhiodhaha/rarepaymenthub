import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  mono?: boolean;
  children: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-[#E3E8EE]/75 text-[#4F5B76]',
  success: 'bg-[#DDFCE5] text-[#09825D]',
  warning: 'bg-[#FFF3D6] text-[#983705]',
  danger: 'bg-[#FEE2E2] text-[#CD3D64]',
  info: 'bg-[#E3F2FD] text-[#0570DE]',
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-[#697386]',
  success: 'bg-[#09825D]',
  warning: 'bg-[#C05621]',
  danger: 'bg-[#CD3D64]',
  info: 'bg-[#0570DE]',
};

export function Badge({ tone = 'neutral', dot = false, mono = false, children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-[4px] px-1.5 py-[2px] text-[11.5px] font-medium leading-4 whitespace-nowrap',
        mono && 'font-mono text-[11px] tabular-nums',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', DOT_CLASSES[tone])} />}
      {children}
    </span>
  );
}
