import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

export function Modal({ open, onClose, title, description, children, className }: ModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-40 bg-[#0F1117]/35 transition-opacity duration-150" />
      <DialogContent
        className={cn(
          'fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2',
          'rounded-[14px] bg-white p-6 rare-popover outline-none',
          'motion-safe:animate-[rare-dialog-in_220ms_cubic-bezier(0.2,0,0,1)]',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <DialogTitle className="text-[15.5px] font-semibold tracking-[-0.018em] text-[#0F1117]">
              {title}
            </DialogTitle>
            {description && (
              <DialogDescription className="mt-1 text-[12.5px] font-mono text-[#6B7285]">
                {description}
              </DialogDescription>
            )}
          </div>
          <DialogClose
            aria-label="Close dialog"
            className="relative inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-[#6B7285] hover:bg-[#F5F6FA] hover:text-[#0F1117] transition-[background-color,color] duration-150 cursor-pointer after:content-[''] after:absolute after:-inset-1.5"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </DialogClose>
        </div>

        <div className="mt-5">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
