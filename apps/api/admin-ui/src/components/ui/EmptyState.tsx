import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-[8px] border border-dashed border-[#D8DEE6] bg-[#F7F9FC]/60 px-6 py-12 text-center',
        className,
      )}
    >
      <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-white text-[#4F5B76] stripe-btn-secondary">
        {icon}
      </div>
      <h3 className="mt-3 text-[14px] font-semibold text-[#1A1F36]">{title}</h3>
      <p className="mt-1 max-w-sm text-[13px] text-[#697386]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
