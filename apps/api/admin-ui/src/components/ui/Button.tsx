import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
  size?: 'sm' | 'md';
  staticPress?: boolean;
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-[#111113] text-white hover:bg-[#232429] rare-primary-btn',
  secondary: 'bg-white text-[#2B3040] hover:text-[#0F1117] rare-surface-btn',
  ghost: 'bg-transparent text-[#5A6072] hover:bg-[#F5F6FA] hover:text-[#0F1117]',
  danger:
    'bg-white text-[#CD3D64] border border-transparent shadow-[0_0_0_1px_rgba(205,61,100,0.28),0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#FFF5F7]',
  link: 'bg-transparent text-[#2563EB] hover:text-[#0F1117] px-0 h-auto',
};

const SIZE_CLASSES: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'h-[30px] pl-2.5 pr-3 text-[12.5px] gap-1.5 rounded-[7px]',
  md: 'h-[32px] pl-3 pr-3.5 text-[13px] gap-1.5 rounded-[7px]',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  staticPress = false,
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center font-medium select-none cursor-pointer whitespace-nowrap tracking-[-0.006em]',
        'transition-[transform,background-color,color,box-shadow] duration-150 ease-out',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6248FF]/30 focus-visible:ring-offset-1',
        'disabled:opacity-45 disabled:pointer-events-none',
        !staticPress && variant !== 'link' && 'enabled:active:scale-[0.96]',
        variant !== 'link' && SIZE_CLASSES[size],
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
    />
  );
}
