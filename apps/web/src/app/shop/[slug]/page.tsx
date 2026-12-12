'use client';

import { API_URL } from '@/lib/api';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

interface PublicProduct {
  id: string;
  name: string;
  category: string;
  brand?: string | null;
  unit: string;
  unitPrice: string;
  trackInventory: boolean;
  availableQty: string | null;
  inStock: boolean;
}

export default function PublicShopOrderPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? '';
  const [shop, setShop] = useState<{ name: string; currency: string; tagline: string } | null>(null);
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ orderReference: string; grandTotal: string; currency: string } | null>(null);
  const [idemKey] = useState(() => `webord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  useEffect(() => {
    if (!slug) return;
    fetch(`${API_URL}/api/v1/public/shop/${encodeURIComponent(slug)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.message || 'Shop catalog unavailable');
        setShop(j.shop);
        setProducts(j.products ?? []);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load shop'));
  }, [slug]);

  const selectedItems = Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, quantity]) => ({ rateListItemId: id, quantity }));

  const estTotal = selectedItems.reduce((sum, it) => {
    const p = products.find((x) => x.id === it.rateListItemId);
    return sum + (p ? Number(p.unitPrice) * it.quantity : 0);
  }, 0);

  async function submitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedItems.length || !customerName.trim() || !customerPhone.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await fetch(`${API_URL}/api/v1/public/shop/${encodeURIComponent(slug)}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerName,
          customerPhone,
          deliveryAddress,
          deliveryNotes,
          idempotencyKey: idemKey,
          items: selectedItems,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || 'Order failed');
      setConfirmed(j);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 flex justify-center">
      <div className="w-full max-w-lg space-y-4">
        <div className="bg-emerald-700 text-white rounded-2xl p-5 shadow">
          <div className="text-[11px] uppercase tracking-wider opacity-85 font-bold">TAZKO Direct Shop Order</div>
          <h1 className="text-xl font-extrabold mt-0.5">{shop?.name ?? 'Loading Shop...'}</h1>
          <div className="text-xs opacity-90 mt-1">{shop?.tagline ?? 'Order directly — shopkeeper confirms your bill'}</div>
        </div>

        {error && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">{error}</div>}

        {confirmed ? (
          <div className="bg-white rounded-2xl border border-emerald-300 p-6 text-center space-y-2 shadow">
            <div className="text-3xl">✅</div>
            <h2 className="text-lg font-extrabold text-emerald-800">Order Received!</h2>
            <p className="text-sm">
              Reference: <strong className="font-mono">{confirmed.orderReference}</strong>
            </p>
            <p className="text-sm font-bold">
              Estimated Total: {confirmed.currency} {confirmed.grandTotal}
            </p>
            <p className="text-xs text-slate-500">The shopkeeper has received your order for confirmation.</p>
          </div>
        ) : (
          <form onSubmit={submitOrder} className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
              <div className="font-extrabold text-sm">Available Products</div>
              {products.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 py-2 border-b last:border-b-0">
                  <div className="min-w-0">
                    <div className="font-bold text-sm truncate">{p.name}</div>
                    <div className="text-xs text-slate-500">
                      {shop?.currency} {p.unitPrice} / {p.unit}
                      {p.trackInventory && (
                        <span className={`ml-2 font-semibold ${p.inStock ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {p.inStock ? `In stock (${p.availableQty})` : 'Out of stock'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={!p.inStock}
                      onClick={() => setCart((c) => ({ ...c, [p.id]: Math.max(0, (c[p.id] ?? 0) - 1) }))}
                      className="w-8 h-8 rounded-lg border font-bold text-sm"
                    >
                      −
                    </button>
                    <span className="w-7 text-center font-bold text-sm">{cart[p.id] ?? 0}</span>
                    <button
                      type="button"
                      disabled={!p.inStock}
                      onClick={() => setCart((c) => ({ ...c, [p.id]: (c[p.id] ?? 0) + 1 }))}
                      className="w-8 h-8 rounded-lg bg-emerald-600 text-white font-bold text-sm disabled:opacity-40"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
              <div className="font-extrabold text-sm">Your Delivery Details</div>
              <input
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Your Name *"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Phone / WhatsApp Number *"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="Delivery Address"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                value={deliveryNotes}
                onChange={(e) => setDeliveryNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={submitting || selectedItems.length === 0}
                className="w-full py-3 rounded-xl bg-emerald-600 text-white font-extrabold text-sm hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting
                  ? 'Submitting Order...'
                  : `Place Order (${shop?.currency ?? 'PKR'} ${estTotal.toFixed(2)})`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
