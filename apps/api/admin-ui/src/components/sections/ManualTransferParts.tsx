import { Plus, X } from 'lucide-react';
import type { AdminPayment, BankAccount } from '../../lib/api';
import { MANUAL_TRANSFER_LIMITS } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatIdr } from '../../lib/format';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

export type FieldErrors = Record<string, string>;

export const DIRECTION_OPTIONS = [
  { value: 'subtract', label: 'Pay less' },
  { value: 'add', label: 'Pay more' },
] as const;

export const EMPTY_ACCOUNT: BankAccount = {
  bank: '',
  bank_name: '',
  account_number: '',
  account_name: '',
};

/** Short bank code the API stores ("BCA Syariah" -> "bca-syariah"). */
export function bankCodeFrom(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
}

export function normalizeAccounts(accounts: BankAccount[]): BankAccount[] {
  return accounts.map((a) => ({
    bank: a.bank || bankCodeFrom(a.bank_name),
    bank_name: a.bank_name.trim(),
    account_number: a.account_number.trim(),
    account_name: a.account_name.trim(),
  }));
}

export function validateAccounts(accounts: BankAccount[], prefix = 'accounts'): FieldErrors {
  const errors: FieldErrors = {};
  if (accounts.length > MANUAL_TRANSFER_LIMITS.accounts.max) {
    errors[prefix] = `Up to ${MANUAL_TRANSFER_LIMITS.accounts.max} accounts.`;
  }
  accounts.forEach((a, i) => {
    const name = a.bank_name.trim();
    if (name.length < 2 || name.length > 60 || bankCodeFrom(name).length < 2) {
      errors[`${prefix}.${i}.bank_name`] = 'Enter a bank name, like BCA.';
    }
    if (!/^[0-9 -]{4,32}$/.test(a.account_number.trim())) {
      errors[`${prefix}.${i}.account_number`] = 'Use 4 to 32 digits.';
    }
    const holder = a.account_name.trim();
    if (holder.length < 2 || holder.length > 80) {
      errors[`${prefix}.${i}.account_name`] = 'Enter the name on the account.';
    }
  });
  return errors;
}

export function validateMaxCode(raw: string): string | null {
  const n = Number(raw);
  const { min, max } = MANUAL_TRANSFER_LIMITS.max_code;
  if (!Number.isInteger(n) || n < min || n > max) return `Use a whole number from ${min} to ${max}.`;
  return null;
}

export function validateMinAmount(raw: string): string | null {
  const n = Number(raw);
  const { min } = MANUAL_TRANSFER_LIMITS.min_amount;
  if (!Number.isInteger(n) || n < min) return `Use at least ${formatIdr(min)}.`;
  return null;
}

/** Manual transfers still waiting on the owner (mirrors the API's awaiting_review filter). */
export function isAwaitingReview(p: AdminPayment): boolean {
  if (p.provider !== 'manual' || p.bank_transfer?.reviewed_at) return false;
  return p.status === 'pending' || (p.status === 'expired' && Boolean(p.bank_transfer?.claimed_at));
}

/**
 * The exact amount to look for in the bank mutation, with the trailing digits that
 * carry the unique code set in full contrast so they're easy to match.
 */
export function TransferAmount({
  amount,
  code,
  className,
}: {
  amount: number;
  code: number;
  className?: string;
}) {
  const text = formatIdr(amount);
  let remaining = String(code).length;
  let split = text.length;
  for (let i = text.length - 1; i >= 0 && remaining > 0; i -= 1) {
    if (/\d/.test(text[i]!)) remaining -= 1;
    split = i;
  }
  return (
    <span className={cn('tabular-nums whitespace-nowrap', className)}>
      <span className="font-medium text-[#6B7080]">{text.slice(0, split)}</span>
      <span className="ml-px rounded-[3px] bg-[#FFF3D6] px-[2px] font-semibold text-[#111113]">
        {text.slice(split)}
      </span>
    </span>
  );
}

export interface AccountsEditorProps {
  accounts: BankAccount[];
  onChange: (accounts: BankAccount[]) => void;
  errors: FieldErrors;
  prefix?: string;
  disabled?: boolean;
}

export function AccountsEditor({
  accounts,
  onChange,
  errors,
  prefix = 'accounts',
  disabled = false,
}: AccountsEditorProps) {
  const max = MANUAL_TRANSFER_LIMITS.accounts.max;

  function update(index: number, patch: Partial<BankAccount>) {
    onChange(accounts.map((a, i) => (i === index ? { ...a, ...patch } : a)));
  }

  return (
    <div className="space-y-2">
      {accounts.length === 0 && (
        <div className="rounded-[6px] border border-dashed border-[#D8DEE6] bg-[#F7F9FC]/60 px-3 py-3 text-[12.5px] text-[#697386]">
          No bank accounts yet. Buyers see the accounts you add here.
        </div>
      )}

      {accounts.map((account, i) => (
        <div
          key={i}
          className="rounded-[8px] bg-[#F7F9FC] ring-1 ring-inset ring-[#E3E8EE] p-3"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11.5px] font-medium text-[#697386]">Account {i + 1}</span>
            <button
              type="button"
              aria-label={`Remove account ${i + 1}`}
              disabled={disabled}
              onClick={() => onChange(accounts.filter((_, j) => j !== i))}
              className="relative inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[#6B7285] hover:bg-white hover:text-[#CD3D64] transition-[background-color,color] duration-150 cursor-pointer disabled:opacity-45 disabled:pointer-events-none after:content-[''] after:absolute after:-inset-2"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1.2fr)] gap-2.5">
            <Input
              id={`${prefix}-${i}-bank`}
              label="Bank"
              placeholder="BCA"
              disabled={disabled}
              value={account.bank_name}
              error={errors[`${prefix}.${i}.bank_name`]}
              onChange={(e) =>
                update(i, { bank_name: e.target.value, bank: bankCodeFrom(e.target.value) })
              }
            />
            <Input
              id={`${prefix}-${i}-number`}
              label="Account number"
              mono
              inputMode="numeric"
              placeholder="1234567890"
              disabled={disabled}
              value={account.account_number}
              error={errors[`${prefix}.${i}.account_number`]}
              onChange={(e) => update(i, { account_number: e.target.value })}
            />
            <Input
              id={`${prefix}-${i}-holder`}
              label="Account holder"
              placeholder="PT Rare Digital"
              disabled={disabled}
              value={account.account_name}
              error={errors[`${prefix}.${i}.account_name`]}
              onChange={(e) => update(i, { account_name: e.target.value })}
            />
          </div>
        </div>
      ))}

      {errors[prefix] && <div className="text-[12px] text-[#CD3D64]">{errors[prefix]}</div>}

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={disabled || accounts.length >= max}
          onClick={() => onChange([...accounts, { ...EMPTY_ACCOUNT }])}
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          Add account
        </Button>
        <span className="text-[11.5px] text-[#8E93A2] tabular-nums">
          {accounts.length} of {max}
        </span>
      </div>
    </div>
  );
}
