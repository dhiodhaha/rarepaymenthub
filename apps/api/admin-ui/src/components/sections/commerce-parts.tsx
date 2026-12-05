import type { ProductInterval } from '../../lib/api';

export function intervalLabel(interval: ProductInterval, count: number): string {
  if (interval === 'one_time') return 'One-time';
  if (count <= 1) return interval === 'month' ? 'Monthly' : 'Yearly';
  return `Every ${count} ${interval === 'month' ? 'months' : 'years'}`;
}

/** QRIS and VA can't pull money on a schedule, so renewals are reminder-driven. */
export function BillingNote() {
  return (
    <p className="rounded-[6px] bg-[#F7F9FC] px-3 py-2 ring-1 ring-inset ring-[#E3E8EE] text-[12px] text-[#464C5E]">
      QRIS and VA can't charge automatically. Rare sends subscription.due 3 days before each
      period ends, and your app asks the customer to pay for the next one.
    </p>
  );
}
