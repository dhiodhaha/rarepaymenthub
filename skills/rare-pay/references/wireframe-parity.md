# 99.99% Gateway-Parity Wireframe & State Machine

Build the payment UI directly inside the target project using **its own typography, surface tokens, border radii, and UI components** (e.g., shadcn `Dialog`/`Sheet`, `Card`, `Button`, `Tabs`). Never look like an external payment gateway iframe.

## Visual Wireframe Structure

```
+-------------------------------------------------------+
| [App Logo] [App Name]             [Sandbox Pill?] [X] |
| Order description · Ref #ORD-2026-0042                |
| Rp150.000                          Sisa waktu 14:52   |
| (optional breakdown if fee_payer === 'customer')      |
+-------------------------------------------------------+
| [ QRIS ]   [ Virtual Account ]   [ Kartu Kredit* ]    |  <-- Driven by GET /v1/methods
+-------------------------------------------------------+
|                                                       |
|  IF QRIS:                                             |
|    +---------------------------+                      |
|    |   Crisp QR Code (white    |  <-- Always white    |
|    |   quiet-zone padding!)    |      bg even in dark |
|    +---------------------------+      mode for scans  |
|    [ Unduh QR ]   [ Perbarui QR ] (auto-refreshes)    |
|    "Scan dengan aplikasi bank atau e-wallet mana pun" |
|                                                       |
|  IF VIRTUAL ACCOUNT:                                  |
|    Bank selector grid (enabled banks only)            |
|    [ Bank Mandiri ]                                   |
|    Nomor VA: 7001 4000 0226 6271          [ Salin ]   |
|    Total transfer persis: Rp150.000       [ Salin ]   |
|    > Cara bayar via m-banking / ATM (accordion)       |
|                                                       |
|  IF CREDIT CARD (only when methods.card.available):   |
|    [ Lanjut ke Halaman Kartu Aman -> ]                |
|                                                       |
+-------------------------------------------------------+
|  [ Test Mode Only: Simulasikan Pembayaran Lunas ]     |
+-------------------------------------------------------+
|  Pembayaran [App Name] · diproses oleh [Parent PT]    |  <-- Prevents NMID confusion!
+-------------------------------------------------------+
```

## Non-Negotiable Parity Details (The 99.99% Checklist)

1. **Dynamic Method Availability (`GET /v1/methods?amount=...`)**
   - Fetch methods first before showing tabs.
   - If `methods.va.available === false` (e.g. project switched to Sumopod without VA fallback), **hide the VA tab cleanly** instead of showing a broken button.
   - If `methods.card.available === false`, hide the Credit Card tab.
   - If `methods.qris.available === false` (e.g. amount > Rp10.000.000), auto-select VA and explain why QRIS is unavailable only if the user inspects it.
2. **QRIS Scannability & Auto-Refresh**
   - Always render the QR code on a **solid `#FFFFFF` card with ≥16px quiet-zone padding** even when the host app is in dark mode — inverted dark QR codes fail on many Indonesian m-banking scanners.
   - Use a lightweight client QR library already in the repo or install `qrcode` (preferred) to render crisp SVG/Canvas + support **Unduh QR (PNG)** for customers paying from the same phone!
   - **Auto-refresh short-lived QRIS (Piti):** when `payment.qris?.refreshable` is `true` and `qris.expires_at` is within **35 seconds**, silently call `POST /api/payments/:id/refresh-qris` and swap `qris.content` with a brief subtle indicator ("QR diperbarui").
3. **Virtual Account Accuracy**
   - Display `va.number` grouped in 4-digit chunks for readability (`7001 4000 0226 6271`), while copying the **raw unspaced digits** to clipboard.
   - Include a copy button for **exact transfer amount** (`payment.total`) and clearly note *"Transfer sesuai nominal persis"*.
   - If `fee_payer === 'customer'` and `fee > 0`, show a 2-line breakdown (`Subtotal + Biaya layanan = Total`).
   - Provide concise collapsible instructions for the selected bank (m-banking / ATM).
4. **Zero Context Switching + NMID Clarity**
   - Header displays **only the project's own brand name, logo, and accent color**.
   - Footer includes one quiet, low-contrast line explaining the registered QRIS/PJP entity name:
     `Pembayaran [Nama Aplikasi] · diproses oleh [Nama Perusahaan]`
     so customers are never alarmed when their banking app shows the parent legal entity on the QRIS confirmation screen.
5. **State Machine & Live Status**
   - States: `loading_methods` → `selecting_method` → `creating_payment` → `awaiting_payment` → `paid` | `expired` | `failed`.
   - Poll `GET /api/payments/:id` every **3 seconds** while `status === 'pending'` (pause polling when `document.hidden === true`, resume immediately on `visibilitychange`).
   - Provide a subtle "Saya sudah bayar — cek status" button calling `POST /api/payments/:id/check` (debounced ≥5s).
   - **Paid state:** Crisp checkmark animation, show reference number, amount, timestamp, method used, and primary CTA back to the app's order/receipt view (always verify server-side before unlocking entitlements!).
   - **Expired state:** Clear message + one-click **"Buat Pembayaran Baru"** button generating a fresh `Idempotency-Key`.
   - **Test mode banner:** Whenever `payment.mode === 'test'`, show an unmistakable sandbox badge + **"Simulasikan Lunas"** button wired to `POST /api/payments/:id/simulate`.
6. **UI Polish Standards**
   - Use `tabular-nums` on every IDR amount and countdown timer.
   - Use `active:scale-[0.96]` on interactive buttons with explicit `transition-property` (never `transition-all`).
   - Maintain concentric border radii (`outerRadius = innerRadius + padding`).
   - Mobile-first: on `< 640px`, prefer a bottom sheet / full-height drawer so QRIS + "Unduh QR" fits above the fold without scrolling.
