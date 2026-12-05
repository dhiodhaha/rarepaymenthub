import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../../lib/cn';

export interface CopyButtonProps {
  value: string;
  ariaLabel: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function CopyButton({ value, ariaLabel, size = 'md', className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard error
    }
  }

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={handleCopy}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-[7px] bg-white text-[#5A6072] rare-surface-btn',
        'hover:text-[#0F1117] enabled:active:scale-[0.96]',
        'transition-[transform,color,box-shadow] duration-150 ease-out cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6248FF]/30',
        'after:content-[""] after:absolute after:-inset-1.5',
        size === 'sm' ? 'h-7 w-7' : 'h-8 w-8',
        className,
      )}
    >
      <Copy
        strokeWidth={1.6}
        className={cn(
          'h-3.5 w-3.5 rare-icon-swap',
          copied ? 'opacity-0 scale-[0.25] blur-[4px]' : 'opacity-100 scale-100 blur-0',
        )}
      />
      <Check
        strokeWidth={2}
        className={cn(
          'h-3.5 w-3.5 absolute text-[#09825D] rare-icon-swap',
          copied ? 'opacity-100 scale-100 blur-0' : 'opacity-0 scale-[0.25] blur-[4px]',
        )}
      />
    </button>
  );
}
