import { Package, Pencil, Plus, Ticket } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type {
  AdminApp,
  AdminClient,
  AdminCoupon,
  AdminProduct,
  CouponDuration,
  ProductInterval,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDateTime, formatIdr } from '../../lib/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Select } from '../ui/Select';
import { Switch } from '../ui/Switch';
import { BillingNote, intervalLabel } from './commerce-parts';

export interface CatalogViewProps {
  client: AdminClient;
  apps: AdminApp[];
}

type Errors = Record<string, string>;

const INTERVAL_OPTIONS = [
  { value: 'one_time', label: 'One-time' },
  { value: 'month', label: 'Monthly' },
  { value: 'year', label: 'Yearly' },
] as const;

const DISCOUNT_OPTIONS = [
  { value: 'percent', label: 'Percent' },
  { value: 'amount', label: 'Fixed amount' },
] as const;

const DURATION_OPTIONS = [
  { value: 'once', label: 'Once' },
  { value: 'forever', label: 'Every renewal' },
] as const;

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function isWholeNumber(raw: string, min: number, max = Number.MAX_SAFE_INTEGER): boolean {
  const n = Number(raw);
  return raw.trim() !== '' && Number.isInteger(n) && n >= min && n <= max;
}

/** "2026-12-31" -> end of that day in the admin's timezone, as an ISO string. */
function endOfDayIso(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1, 23, 59, 59).toISOString();
}

function isoToDateInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function slugKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function CatalogView({ client, apps }: CatalogViewProps) {
  const [appId, setAppId] = useState(apps[0]?.id ?? '');
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [productModal, setProductModal] = useState<AdminProduct | 'new' | null>(null);
  const [couponModal, setCouponModal] = useState<AdminCoupon | 'new' | null>(null);

  useEffect(() => {
    if (!appId && apps[0]) setAppId(apps[0].id);
  }, [apps, appId]);

  useEffect(() => {
    if (!appId) return;
    let active = true;
    setLoading(true);
    setLoadError(null);
    setRowError(null);
    Promise.all([client.listProducts(appId), client.listCoupons(appId)])
      .then(([p, c]) => {
        if (!active) return;
        setProducts(p.data);
        setCoupons(c.data);
      })
      .catch((err) => {
        if (active) setLoadError(errorMessage(err, 'Could not load the catalog.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, appId]);

  async function toggleProduct(p: AdminProduct, next: boolean) {
    setBusyId(p.id);
    setRowError(null);
    setProducts((list) => list.map((x) => (x.id === p.id ? { ...x, active: next } : x)));
    try {
      const res = await client.updateProduct(p.id, { active: next });
      setProducts((list) => list.map((x) => (x.id === p.id ? res.data : x)));
    } catch (err) {
      setProducts((list) => list.map((x) => (x.id === p.id ? p : x)));
      setRowError(`${p.name}: ${errorMessage(err, 'update failed.')}`);
    } finally {
      setBusyId(null);
    }
  }

  async function toggleCoupon(c: AdminCoupon, next: boolean) {
    setBusyId(c.id);
    setRowError(null);
    setCoupons((list) => list.map((x) => (x.id === c.id ? { ...x, active: next } : x)));
    try {
      const res = await client.updateCoupon(c.id, { active: next });
      setCoupons((list) => list.map((x) => (x.id === c.id ? res.data : x)));
    } catch (err) {
      setCoupons((list) => list.map((x) => (x.id === c.id ? c : x)));
      setRowError(`${c.code}: ${errorMessage(err, 'update failed.')}`);
    } finally {
      setBusyId(null);
    }
  }

  if (apps.length === 0) {
    return (
      <EmptyState
        icon={<Package className="h-4 w-4" strokeWidth={1.7} />}
        title="No projects"
        description="Add a project first. Products and coupons belong to a project."
      />
    );
  }

  const productName = new Map(products.map((p) => [p.id, p.name]));
  const hasRecurring = products.some((p) => p.interval !== 'one_time');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12.5px] font-medium text-[#464C5E]">Project</span>
          <Select
            ariaLabel="Project"
            value={appId}
            onChange={setAppId}
            options={apps.map((a) => ({ value: a.id, label: a.name }))}
          />
        </div>
        <span className="text-[12px] text-[#8E93A2]">Products and coupons work in test and live.</span>
      </div>

      {loadError && <div className="text-[12.5px] text-[#CD3D64]">{loadError}</div>}
      {rowError && (
        <div
          role="alert"
          className="rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[12.5px] font-medium text-[#BE123C]"
        >
          {rowError}
        </div>
      )}

      <section className="rounded-[10px] border border-[#EFEFF2] bg-white overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-[#F2F3F6]">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#111113]">Products</h2>
            <p className="mt-0.5 text-[12px] text-[#6B7080]">
              One-time items and subscription plans your app can sell by lookup key.
            </p>
          </div>
          <Button size="sm" variant="primary" onClick={() => setProductModal('new')}>
            <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
            New product
          </Button>
        </div>

        {hasRecurring && (
          <div className="px-4 pt-3">
            <BillingNote />
          </div>
        )}

        {!loading && products.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={<Package className="h-4 w-4" strokeWidth={1.7} />}
              title="No products yet"
              description="Create a product to sell it from your app with one API call."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFEFF2] bg-[#FAFAFB] text-[11.5px] font-medium text-[#6B7080]">
                  <th className="py-2.5 pl-4 pr-3">Product</th>
                  <th className="py-2.5 px-3 text-right">Price</th>
                  <th className="py-2.5 px-3">Billing</th>
                  <th className="py-2.5 px-3">Active</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">
                    <span className="sr-only">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F6] text-[13px]">
                {products.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F9FAFB] transition-colors duration-100">
                    <td className="py-2.5 pl-4 pr-3">
                      <div className={cn('font-medium', p.active ? 'text-[#111113]' : 'text-[#8E93A2]')}>
                        {p.name}
                      </div>
                      <div className="font-mono text-[11px] text-[#8E93A2]">{p.lookup_key}</div>
                      {p.description && (
                        <div className="text-[11.5px] text-[#6B7080] truncate max-w-[260px]">
                          {p.description}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <span className="font-semibold text-[#111113] tabular-nums">{formatIdr(p.price)}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge tone={p.interval === 'one_time' ? 'neutral' : 'info'}>
                        {intervalLabel(p.interval, p.interval_count)}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3">
                      <Switch
                        checked={p.active}
                        disabled={busyId === p.id}
                        onChange={(next) => void toggleProduct(p, next)}
                        ariaLabel={`${p.name} active`}
                      />
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setProductModal(p)}>
                        <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-[10px] border border-[#EFEFF2] bg-white overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-[#F2F3F6]">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#111113]">Coupons</h2>
            <p className="mt-0.5 text-[12px] text-[#6B7080]">
              Codes buyers enter at checkout for a percent or fixed discount.
            </p>
          </div>
          <Button size="sm" variant="primary" onClick={() => setCouponModal('new')}>
            <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
            New coupon
          </Button>
        </div>

        {!loading && coupons.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={<Ticket className="h-4 w-4" strokeWidth={1.7} />}
              title="No coupons yet"
              description="Create a code like LAUNCH20 to give buyers a discount."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#EFEFF2] bg-[#FAFAFB] text-[11.5px] font-medium text-[#6B7080]">
                  <th className="py-2.5 pl-4 pr-3">Code</th>
                  <th className="py-2.5 px-3">Discount</th>
                  <th className="py-2.5 px-3">Applies</th>
                  <th className="py-2.5 px-3">Used</th>
                  <th className="py-2.5 px-3">Expires</th>
                  <th className="py-2.5 px-3">Active</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">
                    <span className="sr-only">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F6] text-[13px]">
                {coupons.map((c) => {
                  const scope = c.product_ids ?? [];
                  const expired = c.expires_at ? new Date(c.expires_at).getTime() < Date.now() : false;
                  const usedUp = c.max_redemptions !== null && c.redeemed_count >= c.max_redemptions;
                  return (
                    <tr key={c.id} className="hover:bg-[#F9FAFB] transition-colors duration-100">
                      <td className="py-2.5 pl-4 pr-3">
                        <span className="font-mono text-[12.5px] font-medium text-[#111113]">{c.code}</span>
                        <div className="text-[11.5px] text-[#8E93A2]">
                          {scope.length === 0
                            ? 'All products'
                            : scope.map((id) => productName.get(id) ?? id).join(', ')}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-[#111113]">
                        {c.percent_off !== null ? `${c.percent_off}% off` : `${formatIdr(c.amount_off ?? 0)} off`}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-[#464C5E]">
                        {c.duration === 'forever' ? 'Every renewal' : 'Once'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                        <span className={usedUp ? 'text-[#983705]' : 'text-[#464C5E]'}>
                          {c.redeemed_count}
                          {c.max_redemptions !== null ? ` / ${c.max_redemptions}` : ''}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-[12px] tabular-nums">
                        {c.expires_at ? (
                          <span className={expired ? 'text-[#983705]' : 'text-[#6B7080]'}>
                            {expired ? 'Expired ' : ''}
                            {formatDateTime(c.expires_at)}
                          </span>
                        ) : (
                          <span className="text-[#8E93A2]">Never</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <Switch
                          checked={c.active}
                          disabled={busyId === c.id}
                          onChange={(next) => void toggleCoupon(c, next)}
                          ariaLabel={`${c.code} active`}
                        />
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setCouponModal(c)}>
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                          Edit
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {productModal && (
        <ProductModal
          client={client}
          appId={appId}
          product={productModal === 'new' ? null : productModal}
          onClose={() => setProductModal(null)}
          onSaved={(saved) => {
            setProducts((list) => {
              const exists = list.some((x) => x.id === saved.id);
              const next = exists ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved];
              return next.sort((a, b) => a.price - b.price);
            });
            setProductModal(null);
          }}
        />
      )}

      {couponModal && (
        <CouponModal
          client={client}
          appId={appId}
          products={products}
          coupon={couponModal === 'new' ? null : couponModal}
          onClose={() => setCouponModal(null)}
          onSaved={(saved) => {
            setCoupons((list) =>
              list.some((x) => x.id === saved.id)
                ? list.map((x) => (x.id === saved.id ? saved : x))
                : [saved, ...list],
            );
            setCouponModal(null);
          }}
        />
      )}
    </div>
  );
}

function ProductModal({
  client,
  appId,
  product,
  onClose,
  onSaved,
}: {
  client: AdminClient;
  appId: string;
  product: AdminProduct | null;
  onClose: () => void;
  onSaved: (p: AdminProduct) => void;
}) {
  const isNew = product === null;
  const [name, setName] = useState(product?.name ?? '');
  const [lookupKey, setLookupKey] = useState(product?.lookup_key ?? '');
  const [keyTouched, setKeyTouched] = useState(false);
  const [description, setDescription] = useState(product?.description ?? '');
  const [price, setPrice] = useState(product ? String(product.price) : '');
  const [interval, setBillingInterval] = useState<ProductInterval>(product?.interval ?? 'one_time');
  const [intervalCount, setIntervalCount] = useState(String(product?.interval_count ?? 1));
  const [errors, setErrors] = useState<Errors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function validate(): Errors {
    const e: Errors = {};
    if (!name.trim() || name.trim().length > 80) e.name = 'Enter a name up to 80 characters.';
    if (!isWholeNumber(price, 1000)) e.price = `Use a whole amount of at least ${formatIdr(1000)}.`;
    if (description.trim().length > 500) e.description = 'Keep it under 500 characters.';
    if (isNew) {
      if (!/^[a-z0-9_-]{2,48}$/.test(lookupKey)) {
        e.lookup_key = 'Use 2 to 48 lowercase letters, numbers, _ or -.';
      }
      if (interval !== 'one_time' && !isWholeNumber(intervalCount, 1, 12)) {
        e.interval_count = 'Use 1 to 12.';
      }
    }
    return e;
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    setSubmitError(null);
    if (Object.keys(e).length > 0) return;
    setSaving(true);
    try {
      const res = isNew
        ? await client.createProduct(appId, {
            lookup_key: lookupKey,
            name: name.trim(),
            description: description.trim() || null,
            price: Number(price),
            interval,
            interval_count: interval === 'one_time' ? 1 : Number(intervalCount),
          })
        : await client.updateProduct(product.id, {
            name: name.trim(),
            description: description.trim() || null,
            price: Number(price),
          });
      onSaved(res.data);
    } catch (err) {
      setSubmitError(errorMessage(err, 'Save failed.'));
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'New product' : `Edit ${product.name}`}
      description={isNew ? undefined : product.lookup_key}
      className="max-h-[88vh] overflow-y-auto"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        <Input
          id="product-name"
          label="Name"
          placeholder="Pro plan"
          value={name}
          error={errors.name}
          onChange={(e) => {
            setName(e.target.value);
            if (isNew && !keyTouched) setLookupKey(slugKey(e.target.value));
          }}
        />
        {isNew && (
          <Input
            id="product-lookup-key"
            label="Lookup key"
            mono
            placeholder="pro_monthly"
            value={lookupKey}
            error={errors.lookup_key}
            hint="Your app uses this to start a checkout. It can't change later."
            onChange={(e) => {
              setKeyTouched(true);
              setLookupKey(e.target.value.toLowerCase());
            }}
          />
        )}
        <Input
          id="product-price"
          label="Price (IDR)"
          type="number"
          mono
          inputMode="numeric"
          placeholder="99000"
          value={price}
          error={errors.price}
          onChange={(e) => setPrice(e.target.value)}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="product-description" className="text-[12.5px] font-medium text-[#2B3040]">
            Description (optional)
          </label>
          <textarea
            id="product-description"
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-[7px] bg-white px-2.5 py-2 text-[13px] text-[#0F1117] rare-input-field placeholder:text-[#8E94A6] focus:outline-none resize-none"
          />
          {errors.description && <span className="text-[12px] text-[#CD3D64]">{errors.description}</span>}
        </div>

        {isNew ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-[12.5px] font-medium text-[#2B3040]">Billing</span>
                <SegmentedControl
                  ariaLabel="Billing interval"
                  options={INTERVAL_OPTIONS}
                  value={interval}
                  onChange={setBillingInterval}
                />
              </div>
              {interval !== 'one_time' && (
                <Input
                  id="product-interval-count"
                  label={interval === 'month' ? 'Every N months' : 'Every N years'}
                  type="number"
                  mono
                  inputMode="numeric"
                  min={1}
                  max={12}
                  value={intervalCount}
                  error={errors.interval_count}
                  onChange={(e) => setIntervalCount(e.target.value)}
                  wrapperClassName="w-32"
                />
              )}
            </div>
            <p className="text-[12px] text-[#6B7285]">
              Billing can't change after you create the product, because subscriptions depend on it.
              To change it, create a new product and turn this one off.
            </p>
            {interval !== 'one_time' && <BillingNote />}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-[6px] bg-[#F7F9FC] px-3 py-2 ring-1 ring-inset ring-[#E3E8EE]">
            <span className="text-[12.5px] text-[#464C5E]">
              Billing: {intervalLabel(product.interval, product.interval_count)}
            </span>
            <span className="text-[11.5px] text-[#8E93A2]">Can't change after creation</span>
          </div>
        )}

        {!isNew && product.interval !== 'one_time' && (
          <p className="text-[12px] text-[#6B7285]">
            A new price applies from each subscriber's next renewal.
          </p>
        )}

        {submitError && (
          <div role="alert" className="text-[12.5px] text-[#CD3D64]">
            {submitError}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? 'Saving…' : isNew ? 'Create product' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CouponModal({
  client,
  appId,
  products,
  coupon,
  onClose,
  onSaved,
}: {
  client: AdminClient;
  appId: string;
  products: AdminProduct[];
  coupon: AdminCoupon | null;
  onClose: () => void;
  onSaved: (c: AdminCoupon) => void;
}) {
  const isNew = coupon === null;
  const [code, setCode] = useState(coupon?.code ?? '');
  const [kind, setKind] = useState<'percent' | 'amount'>(
    coupon && coupon.amount_off !== null ? 'amount' : 'percent',
  );
  const [percentOff, setPercentOff] = useState(coupon?.percent_off != null ? String(coupon.percent_off) : '');
  const [amountOff, setAmountOff] = useState(coupon?.amount_off != null ? String(coupon.amount_off) : '');
  const [duration, setDuration] = useState<CouponDuration>(coupon?.duration ?? 'once');
  const [scope, setScope] = useState<string[]>(coupon?.product_ids ?? []);
  const [maxRedemptions, setMaxRedemptions] = useState(
    coupon?.max_redemptions != null ? String(coupon.max_redemptions) : '',
  );
  const [expires, setExpires] = useState(isoToDateInput(coupon?.expires_at ?? null));
  const [errors, setErrors] = useState<Errors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const hasRecurring = products.some((p) => p.interval !== 'one_time');

  function validate(): Errors {
    const e: Errors = {};
    if (isNew) {
      if (!/^[A-Z0-9_-]{3,32}$/.test(code)) e.code = 'Use 3 to 32 letters, numbers, _ or -.';
      if (kind === 'percent' && !isWholeNumber(percentOff, 1, 100)) e.percent_off = 'Use 1 to 100. 100 makes it free.';
      if (kind === 'amount' && !isWholeNumber(amountOff, 1)) e.amount_off = 'Use a whole amount above 0.';
    }
    if (maxRedemptions.trim()) {
      if (!isWholeNumber(maxRedemptions, 1)) e.max_redemptions = 'Use a whole number, or leave blank.';
      else if (coupon && Number(maxRedemptions) < coupon.redeemed_count) {
        e.max_redemptions = `It's already been used ${coupon.redeemed_count} times.`;
      }
    }
    const expiryChanged = expires !== isoToDateInput(coupon?.expires_at ?? null);
    if (expires && expiryChanged && new Date(endOfDayIso(expires)).getTime() < Date.now()) {
      e.expires = 'Pick today or a later date.';
    }
    return e;
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    setSubmitError(null);
    if (Object.keys(e).length > 0) return;
    setSaving(true);
    const max = maxRedemptions.trim() ? Number(maxRedemptions) : null;
    const expiresAt = expires ? endOfDayIso(expires) : null;
    try {
      const res = isNew
        ? await client.createCoupon(appId, {
            code,
            percent_off: kind === 'percent' ? Number(percentOff) : null,
            amount_off: kind === 'amount' ? Number(amountOff) : null,
            duration,
            product_ids: scope.length > 0 ? scope : null,
            max_redemptions: max,
            expires_at: expiresAt,
          })
        : await client.updateCoupon(coupon.id, {
            max_redemptions: max,
            expires_at: expiresAt,
          });
      onSaved(res.data);
    } catch (err) {
      setSubmitError(errorMessage(err, 'Save failed.'));
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'New coupon' : `Edit ${coupon.code}`}
      className="max-h-[88vh] overflow-y-auto"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {isNew ? (
          <>
            <Input
              id="coupon-code"
              label="Code"
              mono
              placeholder="LAUNCH20"
              value={code}
              error={errors.code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />

            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-[12.5px] font-medium text-[#2B3040]">Discount</span>
                <SegmentedControl
                  ariaLabel="Discount type"
                  options={DISCOUNT_OPTIONS}
                  value={kind}
                  onChange={setKind}
                />
              </div>
              {kind === 'percent' ? (
                <Input
                  id="coupon-percent"
                  label="Percent off"
                  type="number"
                  mono
                  inputMode="numeric"
                  placeholder="20"
                  value={percentOff}
                  error={errors.percent_off}
                  onChange={(e) => setPercentOff(e.target.value)}
                  wrapperClassName="w-32"
                />
              ) : (
                <Input
                  id="coupon-amount"
                  label="Amount off (IDR)"
                  type="number"
                  mono
                  inputMode="numeric"
                  placeholder="10000"
                  value={amountOff}
                  error={errors.amount_off}
                  onChange={(e) => setAmountOff(e.target.value)}
                  wrapperClassName="w-40"
                />
              )}
            </div>

            {hasRecurring && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[12.5px] font-medium text-[#2B3040]">On subscriptions</span>
                <SegmentedControl
                  ariaLabel="Coupon duration"
                  options={DURATION_OPTIONS}
                  value={duration}
                  onChange={setDuration}
                  className="self-start"
                />
                <span className="text-[12px] text-[#6B7285]">
                  {duration === 'once'
                    ? 'Discounts the first payment only.'
                    : 'Discounts the first payment and every renewal.'}
                </span>
              </div>
            )}

            <fieldset className="space-y-1.5">
              <legend className="text-[12.5px] font-medium text-[#2B3040]">Products</legend>
              {products.length === 0 ? (
                <p className="text-[12px] text-[#6B7285]">Applies to everything this project sells.</p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {products.map((p) => {
                      const on = scope.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setScope((s) => (on ? s.filter((id) => id !== p.id) : [...s, p.id]))
                          }
                          className={cn(
                            'h-7 rounded-full border px-2.5 text-[12px] font-medium cursor-pointer transition-[background-color,border-color,color] duration-150',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6248FF]/30',
                            on
                              ? 'border-[#111113] bg-[#111113] text-white'
                              : 'border-[#CFD4DF] bg-white text-[#464C5E] hover:border-[#858B9D] hover:text-[#0F1117]',
                          )}
                        >
                          {p.name}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[12px] text-[#6B7285]">
                    {scope.length === 0
                      ? 'None picked: the coupon works on every product.'
                      : `Works on ${scope.length} ${scope.length === 1 ? 'product' : 'products'} only.`}
                  </span>
                </>
              )}
            </fieldset>
          </>
        ) : (
          <div className="rounded-[6px] bg-[#F7F9FC] px-3 py-2 ring-1 ring-inset ring-[#E3E8EE] text-[12.5px] text-[#464C5E]">
            {coupon.percent_off !== null
              ? `${coupon.percent_off}% off`
              : `${formatIdr(coupon.amount_off ?? 0)} off`}
            {' · '}
            {coupon.duration === 'forever' ? 'every renewal' : 'once'}
            <div className="text-[11.5px] text-[#8E93A2]">
              The code and discount can't change. Create a new coupon instead.
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            id="coupon-max"
            label="Max uses (optional)"
            type="number"
            mono
            inputMode="numeric"
            placeholder="Unlimited"
            value={maxRedemptions}
            error={errors.max_redemptions}
            onChange={(e) => setMaxRedemptions(e.target.value)}
          />
          <Input
            id="coupon-expires"
            label="Expires (optional)"
            type="date"
            value={expires}
            error={errors.expires}
            hint={expires ? 'Ends at the end of that day.' : 'Never expires.'}
            onChange={(e) => setExpires(e.target.value)}
          />
        </div>

        {submitError && (
          <div role="alert" className="text-[12.5px] text-[#CD3D64]">
            {submitError}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? 'Saving…' : isNew ? 'Create coupon' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
