'use client';

import { API_URL } from '@/lib/api';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

interface PassbookData {
  shopName: string;
  currency: string;
  customerFirstName: string;
  currentBalance: string;
  scopeType: string;
  status: string;
  expiresAt: string;
  customerNote?: string | null;
  disputeReason?: string | null;
  resolutionNote?: string | null;
  notice: string;
  scopedOrder?: {
    orderNumber: string;
    status: string;
    paymentStatus: string;
    grandTotal: string;
    paidAllocated: string;
    cashCollected: string;
    udhaarAdded: string;
    proofPhotoUrl?: string | null;
    items: Array<{ name: string; unit: string; quantity: string; unitPrice: string; lineTotal: string }>;
  } | null;
  scopedPayment?: {
    amount: string;
    currency: string;
    method: string;
    evidenceStatus: string;
    externalReference?: string | null;
  } | null;
  scopedKhata: Array<{ id: string; type: string; amount: string; balanceAfter: string; note?: string | null; createdAt: string }>;
}

export default function PublicPassbookPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? '';
  const [data, setData] = useState<PassbookData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`${API_URL}/api/v1/public/passbook/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.message || 'Passbook link unavailable');
        setData(j);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load passbook'));
  }, [token]);

  async function respond(action: 'CONFIRM' | 'DISPUTE') {
    setSubmitting(true);
    try {
      const r = await fetch(`${API_URL}/api/v1/public/passbook/${encodeURIComponent(token)}/respond`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, note: note.trim() || undefined }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || 'Failed to submit response');
      setDoneMsg(action === 'CONFIRM' ? '✅ Aapki tasdeeq record ho gayi hai!' : '⚠️ Aapka aitraz shopkeeper ko bhej diya gaya hai.');
      setData((prev) => (prev ? { ...prev, status: j.status } : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 flex items-center justify-center">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-lg p-5 space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">TAZKO Mutual Trust Passbook</div>
            <h1 className="text-lg font-extrabold">{data?.shopName ?? 'Shop Passbook'}</h1>
          </div>
          {data && (
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                data.status === 'CONFIRMED'
                  ? 'bg-emerald-100 text-emerald-800'
                  : data.status === 'DISPUTED'
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-indigo-100 text-indigo-800'
              }`}
            >
              {data.status}
            </span>
          )}
        </div>

        {error && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold">{error}</div>}
        {doneMsg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-bold">{doneMsg}</div>}

        {data && (
          <>
            <div className="p-3 rounded-xl bg-slate-50 border flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-500">Customer</div>
                <div className="font-bold">{data.customerFirstName}</div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Current Khata Balance</div>
                <div className="font-extrabold text-base">{data.currency} {data.currentBalance}</div>
              </div>
            </div>

            {data.scopedOrder && (
              <div className="p-3 rounded-xl border space-y-2 text-xs">
                <div className="font-extrabold text-sm">Order {data.scopedOrder.orderNumber} ({data.scopedOrder.status})</div>
                {data.scopedOrder.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between">
                    <span>{it.quantity} {it.unit} {it.name}</span>
                    <span className="font-semibold">{data.currency} {it.lineTotal}</span>
                  </div>
                ))}
                <div className="border-t pt-2 flex justify-between font-extrabold text-sm">
                  <span>Total</span>
                  <span>{data.currency} {data.scopedOrder.grandTotal}</span>
                </div>
                {data.scopedOrder.proofPhotoUrl && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[11px] text-emerald-700 font-semibold">📸 Delivery proof recorded</div>
                    <img
                      src={`${API_URL}${data.scopedOrder.proofPhotoUrl}`}
                      alt={`Delivery proof for ${data.scopedOrder.orderNumber}`}
                      className="w-full max-h-48 object-cover rounded-xl border border-slate-200"
                    />
                  </div>
                )}
              </div>
            )}

            {data.scopedPayment && (
              <div className="p-3 rounded-xl border text-xs space-y-1">
                <div className="font-extrabold">Payment Entry ({data.scopedPayment.method})</div>
                <div>Amount: <strong>{data.scopedPayment.currency} {data.scopedPayment.amount}</strong></div>
                <div>Status: <strong>{data.scopedPayment.evidenceStatus}</strong></div>
              </div>
            )}

            {data.scopedKhata.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-600">Scoped Ledger Entry</div>
                {data.scopedKhata.map((k) => (
                  <div key={k.id} className="p-2.5 rounded-xl border text-xs flex justify-between">
                    <div>
                      <div className="font-bold">{k.type}</div>
                      <div className="text-slate-500">{k.note ?? ''}</div>
                    </div>
                    <div className="text-right font-mono font-bold">
                      {data.currency} {k.amount}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {['CONFIRMED', 'DISPUTED', 'REVOKED'].includes(data.status) ? (
              <div className="p-3 rounded-xl bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700">
                This passbook entry is finalized as <strong>{data.status}</strong>.
                {data.resolutionNote ? ` Note: ${data.resolutionNote}` : ''}
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional note or dispute reason..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void respond('CONFIRM')}
                    className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 disabled:opacity-50"
                  >
                    ✓ Confirm (Theek Hai)
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void respond('DISPUTE')}
                    className="py-2.5 rounded-xl bg-rose-600 text-white font-bold text-sm hover:bg-rose-700 disabled:opacity-50"
                  >
                    ⚠️ Dispute (Aitraz)
                  </button>
                </div>
              </div>
            )}

            <p className="text-[10px] text-slate-500 leading-relaxed">{data.notice}</p>
          </>
        )}
      </div>
    </div>
  );
}
