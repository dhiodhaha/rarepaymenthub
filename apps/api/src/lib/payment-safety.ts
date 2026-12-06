/**
 * Rules every app integrating Rare must follow so one order is never charged or fulfilled twice.
 * Served in llms.txt and the MCP checkout blueprint, and mirrored in skills/rare-pay.
 */
export const PAYMENT_SAFETY_RULES = [
  'Use one reference per order (e.g. your order id) and never reuse it for another order. Rare refuses a second payment once the reference is paid (409 reference_already_paid) and reuses an open payment for the same method and amount instead of opening a new QR/VA.',
  'Switching method (QRIS to VA, another bank) on an open order: send "replace_pending": true, or POST /v1/payments/:id/cancel first. Without either, Rare answers 409 reference_has_pending_payment with the open payment_id; keep showing that one.',
  'Fulfill only on the server: from the verified payment.paid webhook or a server-side GET /v1/payments/:id. Never from a browser redirect, a return_url hit or client state.',
  'Before fulfilling, check payment.reference is your order, payment.amount equals the order amount, payment.mode matches your key, and the order is not fulfilled yet. Mark it fulfilled in the same database transaction that records the payment id.',
  'Deduplicate webhooks by event.id and make fulfillment idempotent per order, because webhooks retry and polling can race the webhook.',
  'Piti and Sumopod cannot void a QR/VA, so a canceled or expired payment can still be paid. It arrives as payment.paid with paid_late: true (and canceled_at when you canceled it). Accept the money: fulfill if the order is still open, otherwise refund or credit it.',
  'payment.paid with duplicate_of set means this order was already paid by another payment: do not fulfill again. Refund it or credit the customer; /admin marks it "Duplicate · refund".',
  'Handle payment.canceled like payment.expired in your UI (stop showing that QR/VA). Never show two payable QR/VA codes for one order at once.',
] as const;
