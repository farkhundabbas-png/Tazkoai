'use client';

import { API_URL, apiFetch } from '@/lib/api';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

interface ScopedRiderOrder {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  grandTotal: string;
  cashCollected: string;
  udhaarAdded: string;
  currency: string;
  deliveryAddress: string | null;
  deliveryNotes: string | null;
  shopName: string;
  paymentAccountDetails: string | null;
  customerName: string;
  customerPhone: string | null;
  riderName: string;
  items: Array<{ name: string; unit: string; quantity: string; unitPrice: string; lineTotal: string }>;
}

export default function RiderPortalPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [order, setOrder] = useState<ScopedRiderOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paymentMode, setPaymentMode] = useState<'FULL_CASH' | 'PARTIAL_CASH_UDHAAR' | 'FULL_UDHAAR' | 'DIGITAL_TRANSFER'>('FULL_CASH');
  const [cashCollected, setCashCollected] = useState('');
  const [address, setAddress] = useState('');
  const [gpsPinUrl, setGpsPinUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [proofPhotoUrl, setProofPhotoUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  function captureGpsWithPermission() {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported on this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const link = `https://maps.google.com/?q=${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
        setGpsPinUrl(link);
        setStatusMsg('GPS location pin captured with rider permission.');
      },
      () => setError('Location permission denied — delivery can still be completed without GPS.'),
    );
  }

  useEffect(() => {
    apiFetch<{ order: ScopedRiderOrder }>(`/api/v1/rider/${encodeURIComponent(token)}`)
      .then((res) => {
        setOrder(res.order);
        setAddress(res.order.deliveryAddress ?? '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load rider delivery slip'));
  }, [token]);

  async function submitDelivery(failed = false) {
    if (!order) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        idempotentReplay: boolean;
        newKhataBalance?: string;
        receiptText?: string;
        message?: string;
      }>(`/api/v1/rider/${encodeURIComponent(token)}/complete`, {
        method: 'POST',
        body: {
          paymentMode,
          ...(paymentMode === 'PARTIAL_CASH_UDHAAR' ? { cashCollected: Number(cashCollected || 0) } : {}),
          deliveryAddress: address || undefined,
          deliveryNotes: notes || undefined,
          proofPhotoUrl: proofPhotoUrl || undefined,
          gpsPinUrl: gpsPinUrl || undefined,
          failed,
          failureReason: failed ? notes || 'Customer unavailable' : undefined,
        },
      });
      setStatusMsg(
        failed
          ? 'Failed delivery recorded.'
          : res.idempotentReplay
            ? res.message ?? 'Delivery was already completed (no duplicate Khata entry).'
            : 'Delivery completed! Customer saved & Udhaar Khata updated atomically.',
      );
      if (res.receiptText) setReceipt(res.receiptText);
      const refreshed = await apiFetch<{ order: ScopedRiderOrder }>(`/api/v1/rider/${encodeURIComponent(token)}`);
      setOrder(refreshed.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delivery submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen p-4 flex justify-center" style={{ background: 'var(--bg-app)' }}>
      <div className="w-full max-w-md space-y-4">
        <div className="tazko-card p-5">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
              🛵 TAZKO Scoped Rider Slip
            </span>
            {order && (
              <span className="text-xs font-mono font-bold text-indigo-700">{order.orderNumber}</span>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-xl text-sm bg-rose-50 text-rose-700 border border-rose-200 mb-3">
              {error}
            </div>
          )}

          {statusMsg && (
            <div className="p-3 rounded-xl text-sm bg-emerald-50 text-emerald-800 border border-emerald-200 mb-3 font-medium">
              {statusMsg}
            </div>
          )}

          {!order && !error && <div className="text-sm text-slate-500 py-8 text-center">Loading delivery slip...</div>}

          {order && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-xs text-slate-500">Shop: {order.shopName}</div>
                <div className="text-base font-bold mt-0.5">{order.customerName}</div>
                {order.customerPhone && <div className="text-xs text-slate-600">{order.customerPhone}</div>}
                <div className="text-xs font-semibold mt-1 text-indigo-700">
                  Status: {order.status} • Payment: {order.paymentStatus}
                </div>
                <div className="flex flex-wrap gap-2 mt-2">
                  {order.deliveryAddress && (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.deliveryAddress)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-100 text-indigo-800"
                    >
                      🗺️ Navigate in Maps
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={captureGpsWithPermission}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-100 text-emerald-800"
                  >
                    📍 {gpsPinUrl ? 'GPS Pin Ready' : 'Capture Delivery GPS'}
                  </button>
                </div>
              </div>

              <div>
                <div className="text-xs font-bold uppercase text-slate-500 mb-1.5">Order Items</div>
                <div className="divide-y border rounded-xl overflow-hidden" style={{ borderColor: 'var(--border-subtle)' }}>
                  {order.items.map((item, idx) => (
                    <div key={idx} className="flex justify-between px-3 py-2 text-sm bg-white">
                      <span>
                        {item.name} <span className="text-xs text-slate-500">({item.quantity} {item.unit})</span>
                      </span>
                      <span className="font-semibold">
                        {order.currency} {item.lineTotal}
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between px-3 py-2.5 text-sm font-extrabold bg-indigo-50 text-indigo-900">
                    <span>Grand Total</span>
                    <span>
                      {order.currency} {order.grandTotal}
                    </span>
                  </div>
                </div>
              </div>

              {order.status !== 'DELIVERED' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Verified Delivery Address</label>
                    <input
                      className="w-full px-3 py-2 text-sm tazko-input"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="House / Street / Sector"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Payment Collected</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          ['FULL_CASH', '💵 Full Cash'],
                          ['PARTIAL_CASH_UDHAAR', '⚡ Partial Cash + Udhaar'],
                          ['FULL_UDHAAR', '📒 Full Udhaar'],
                          ['DIGITAL_TRANSFER', '📱 Easypaisa / Bank'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setPaymentMode(mode)}
                          className={`p-2.5 rounded-xl text-xs font-bold border text-left ${
                            paymentMode === mode
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {paymentMode === 'PARTIAL_CASH_UDHAAR' && (
                    <div>
                      <label className="block text-xs font-semibold mb-1">
                        Cash Collected ({order.currency}) — Remaining goes to Udhaar Khata
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max={order.grandTotal}
                        className="w-full px-3 py-2 text-sm tazko-input"
                        value={cashCollected}
                        onChange={(e) => setCashCollected(e.target.value)}
                        placeholder={`e.g. 500 out of ${order.grandTotal}`}
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold mb-1">📸 Delivery Photo Proof (Camera / Upload)</label>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="w-full text-xs mb-1.5"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const form = new FormData();
                          form.append('file', file);
                          const resp = await fetch(`${API_URL}/api/v1/public/rider/${encodeURIComponent(token)}/proof`, {
                            method: 'POST',
                            body: form,
                          });
                          const j = await resp.json();
                          if (!resp.ok) throw new Error(j.message || 'Proof upload failed');
                          setProofPhotoUrl(j.proofPhotoUrl || (j.proofUploaded ? `Uploaded (${Math.round((j.sizeBytes || 0) / 1024)} KB)` : ''));
                          setStatusMsg('📸 Delivery proof photo uploaded securely!');
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Proof upload failed');
                        }
                      }}
                    />
                    <input
                      className="w-full px-3 py-2 text-sm tazko-input"
                      value={proofPhotoUrl}
                      onChange={(e) => setProofPhotoUrl(e.target.value)}
                      placeholder="Photo proof reference or uploaded URL"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Rider Notes</label>
                    <input
                      className="w-full px-3 py-2 text-sm tazko-input"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Left with gatekeeper / delivered to customer"
                    />
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => submitDelivery(false)}
                      className="flex-1 py-3 rounded-xl font-bold text-sm tazko-dukan-cta disabled:opacity-50"
                    >
                      {submitting ? 'Submitting...' : '✅ Mark Delivered'}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => submitDelivery(true)}
                      className="px-4 py-3 rounded-xl font-bold text-xs bg-rose-100 text-rose-700"
                    >
                      Failed
                    </button>
                  </div>
                </div>
              )}

              {receipt && (
                <div className="p-3 rounded-xl bg-slate-900 text-slate-100 text-xs font-mono whitespace-pre-wrap">
                  {receipt}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
