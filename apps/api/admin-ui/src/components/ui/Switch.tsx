import { Switch as UiSwitch, SwitchThumb } from '@ui-sdk/react/switch';
import { cn } from '../../lib/cn';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
  tone?: 'brand' | 'amber';
  className?: string;
}

export function Switch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  tone = 'brand',
  className,
}: SwitchProps) {
  return (
    <UiSwitch
      checked={checked}
      onCheckedChange={onChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-[2px] cursor-pointer',
        'bg-[#CBD2D9] transition-[background-color] duration-150 ease-out',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#635BFF]/30 focus-visible:ring-offset-1',
        'disabled:opacity-45 disabled:pointer-events-none',
        'before:content-[""] before:absolute before:-inset-2',
        tone === 'amber' ? 'data-checked:bg-[#D97706]' : 'data-checked:bg-[#2563EB]',
        className,
      )}
    >
      <SwitchThumb
        className={cn(
          'block h-[14px] w-[14px] rounded-full bg-white shadow-[0_1px_2px_rgba(26,31,54,0.22)]',
          'transition-transform duration-150 ease-out data-checked:translate-x-[14px]',
        )}
      />
    </UiSwitch>
  );
}
