# Payment Email & Receipt Options

Neither Piti.id nor Sumopod Managed Payment sends automatic customer emails. Always ask the user which option fits the current project before implementing email logic.

## Decision Question to Ask Up Front

> **Bagaimana bukti bayar (receipt) untuk project ini?**
> 1. **Tanpa email — cukup masuk ke riwayat pembayaran di dalam aplikasi** *(rekomendasi default paling ringan, nol setup email).*
> 2. **Kirim email dari domain project ini sendiri** (mis. `billing@domainproject.com` lewat provider email yang sudah ada di repo, seperti Resend / Postmark / Nodemailer / Cloudflare Email).
> 3. **Fallback email lewat Rare / Cloudflare Email** (jika project belum punya provider email sendiri tapi tetap butuh kirim struk).

---

## Option 1: Payment History Only (No Email — Default)
- On `payment.paid` webhook, update the app's `payments` / `orders` table to `paid` with `paid_at`, `method`, `total`, and `reference`.
- Render an inline **Bukti Pembayaran** view (or printable receipt modal) directly in the app's order history page.
- Zero external email dependencies, zero SPF/DKIM setup, zero context switching.

## Option 2: Project-Domain Email (Branded)
- Triggered strictly inside the verified `POST /api/webhooks/rare` handler when `event.type === 'payment.paid'` (never from the browser `onPaid` callback!).
- Guard with `event.id` idempotency so webhook retries never send duplicate emails.
- Send from the project's own domain (`From: "[App Name]" <billing@app-domain.com>`).
- Keep the email plain, high-contrast, and matching the project's Brand Hub:
  - Subject: `Pembayaran berhasil · [Reference] ([App Name])`
  - Body: App logo/name, `Rp Total`, Reference, Method (`QRIS` / `Virtual Account`), Paid timestamp, CTA button back to the order in the app, and one quiet footer line: `Pembayaran [App Name] · diproses oleh [Parent Entity]`.

## Option 3: Optional Cloudflare / Rare Email Fallback
- Only wire this if the user explicitly wants email receipts AND the target project has no email sender configured.
- Use Cloudflare Email Workers / Resend with `From: "[App Name]" <pay@buildwithrare.com>` and `Reply-To` set to the project's support email.
