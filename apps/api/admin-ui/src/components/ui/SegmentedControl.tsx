import {
  SegmentedControl as UiSegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { cn } from '../../lib/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  disabled = false,
  ariaLabel = 'Select option',
  className,
}: SegmentedControlProps<T>) {
  return (
    <UiSegmentedControl
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next && next !== value) {
          onChange(next as T);
        }
      }}
      className={cn(
        'rounded-[7px] bg-[#F1F5F9] p-[2px] shadow-[inset_0_0_0_1px_rgba(60,66,87,0.1)]',
        disabled && 'opacity-50 pointer-events-none',
        className,
      )}
    >
      <SegmentedControlIndicator className="rounded-[5px] bg-white shadow-[0_1px_2px_rgba(26,31,54,0.1),0_0_0_1px_rgba(60,66,87,0.08)]" />
      {options.map((opt) => (
        <SegmentedControlItem
          key={opt.value}
          value={opt.value}
          className={cn(
            'h-[24px] px-2.5 rounded-[5px] text-[12px] font-medium cursor-pointer select-none',
            'text-[#697386] hover:text-[#1A1F36] data-checked:text-[#1A1F36]',
            'transition-colors duration-150 focus-visible:outline-none',
          )}
        >
          {opt.label}
        </SegmentedControlItem>
      ))}
    </UiSegmentedControl>
  );
}
