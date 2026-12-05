import type { InputHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  mono?: boolean;
  wrapperClassName?: string;
}

export function Input({
  label,
  hint,
  error,
  mono = false,
  id,
  className,
  wrapperClassName,
  ...props
}: InputProps) {
  const inputId =
    id ?? (label ? `field-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);

  const inputEl = (
    <input
      id={inputId}
      className={cn(
        'h-[34px] w-full rounded-[7px] bg-white px-2.5 text-[13px] text-[#0F1117] rare-input-field',
        'placeholder:text-[#8E94A6] transition-[border-color,box-shadow,background-color] duration-150 ease-out',
        'focus:outline-none disabled:bg-[#F7F8FB] disabled:text-[#8E94A6]',
        mono && 'font-mono text-[12px] tracking-normal',
        error && 'border-[#CD3D64] focus:border-[#CD3D64] focus:shadow-[0_0_0_3px_rgba(205,61,100,0.16)]',
        className,
      )}
      {...props}
    />
  );

  if (!label && !hint && !error) return inputEl;

  return (
    <div className={cn('flex flex-col gap-1.5', wrapperClassName)}>
      {label && (
        <label htmlFor={inputId} className="text-[12.5px] font-medium text-[#2B3040]">
          {label}
        </label>
      )}
      {inputEl}
      {error ? (
        <span className="text-[12px] text-[#CD3D64]">{error}</span>
      ) : hint ? (
        <span className="text-[12px] text-[#6B7285]">{hint}</span>
      ) : null}
    </div>
  );
}
