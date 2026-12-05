import {
  Select as UiSelect,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  dashed?: boolean;
  className?: string;
}

const EMPTY_SENTINEL = '__all__';

export function Select({
  options,
  value,
  onChange,
  placeholder = 'Select…',
  ariaLabel,
  dashed = false,
  className,
}: SelectProps) {
  const normalizedOptions = options.map((opt) => ({
    value: opt.value === '' ? EMPTY_SENTINEL : opt.value,
    label: opt.label,
  }));
  const currentValue = value === '' ? EMPTY_SENTINEL : value;

  return (
    <UiSelect
      items={normalizedOptions}
      value={currentValue}
      onValueChange={(next) => {
        if (typeof next === 'string') {
          onChange(next === EMPTY_SENTINEL ? '' : next);
        }
      }}
      placeholder={placeholder}
    >
      <SelectTrigger
        aria-label={ariaLabel}
        className={cn(
          'inline-flex items-center justify-between gap-2 text-[12.5px] font-medium cursor-pointer select-none',
          'transition-[background-color,border-color,color,box-shadow] duration-150 ease-out',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6248FF]/30',
          dashed
            ? 'h-7 rounded-full border border-dashed border-[#CFD4DF] bg-white px-2.5 text-[#464C5E] hover:border-[#858B9D] hover:text-[#0F1117]'
            : 'h-8 rounded-[7px] bg-white px-2.5 text-[#2B3040] rare-surface-btn',
          className,
        )}
      >
        <SelectValue />
        <ChevronDown className="h-3.5 w-3.5 text-[#7A8194] shrink-0" strokeWidth={1.7} />
      </SelectTrigger>

      <SelectContent className="z-50 min-w-[176px] rounded-[10px] bg-white p-1 rare-popover">
        {normalizedOptions.map((opt) => (
          <SelectItem
            key={opt.value}
            value={opt.value}
            className="flex items-center justify-between gap-3 rounded-[6px] px-2.5 py-1.5 text-[12.5px] text-[#3F4556] cursor-pointer outline-none data-highlighted:bg-[#F5F6FA] data-highlighted:text-[#0F1117] data-selected:font-medium data-selected:text-[#6248FF]"
          >
            <span>{opt.label}</span>
            <SelectItemIndicator>
              <Check className="h-3.5 w-3.5 text-[#6248FF]" strokeWidth={2} />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </UiSelect>
  );
}
