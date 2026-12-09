'use client';

import { API_URL, apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

// ============================================================================
// 1. Orders & Deterministic Auto-Bill + Rider Link + CSV Export
// ============================================================================

export function OrdersView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const [orderText, setOrderText] = useState('2 kilo aata, 1 kilo chawal aur 3 litre oil');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [deliveryFee, setDeliveryFee] = useState('0');
  const [calcResult, setCalcResult] = useState<{
    matchedItems: Array<{ rateListItemId: string; name: string; unit: string; quantity: string; unitPrice: string; lineTotal: string }>;
    unmatchedSegments: string[];
    subtotal: string;
  } | null>(null);
  const [riderLinkModal, setRiderLinkModal] = useState<{ orderNumber: string; url: string } | null>(null);

  const { data: ordersData } = useQuery({
    queryKey: ['orders', workspace.id],
    queryFn: () =>
      apiFetch<{
        orders: Array<{
          id: string;
          orderNumber: string;
          status: string;
          paymentStatus: string;
          grandTotal: string;
          cashCollected: string;
          udhaarAdded: string;
          sourceChannel: string;
          deliveryAddress: string | null;
          customer: { id: string; name: string; phone: string | null };
          rider: { id: string; name: string } | null;
          items: Array<{ name: string; unit: string; quantity: string; lineTotal: string }>;
        }>;
      }>(`/api/v1/workspaces/${workspace.id}/orders`, { workspaceId: workspace.id }),
  });

  const { data: customersData } = useQuery({
    queryKey: ['customers', workspace.id],
    queryFn: () =>
      apiFetch<{ customers: Array<{ id: string; name: string; phone: string | null }> }>(
        `/api/v1/workspaces/${workspace.id}/customers`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: ridersData } = useQuery({
    queryKey: ['riders', workspace.id],
    queryFn: () =>
      apiFetch<{ riders: Array<{ id: string; name: string; phone: string }> }>(
        `/api/v1/workspaces/${workspace.id}/riders`,
        { workspaceId: workspace.id },
      ),
  });

  const customers = customersData?.customers ?? [];
  const riders = ridersData?.riders ?? [];
  const orders = ordersData?.orders ?? [];

  async function calculateAutoBill() {
    try {
      const res = await apiFetch<{ parsed: NonNullable<typeof calcResult> }>(
        `/api/v1/workspaces/${workspace.id}/rate-list/calculate`,
        { method: 'POST', workspaceId: workspace.id, body: { orderText } },
      );
      setCalcResult(res.parsed);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Auto-bill calculation failed');
    }
  }

  async function createOrderFromCalc() {
    const custId = selectedCustomerId || customers[0]?.id;
    if (!custId || !calcResult || calcResult.matchedItems.length === 0) {
      showToast('Select a customer and calculate valid rate-list items first');
      return;
    }
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/orders`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          customerId: custId,
          items: calcResult.matchedItems.map((i) => ({
            rateListItemId: i.rateListItemId,
            name: i.name,
            unit: i.unit,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
          })),
          deliveryFee: Number(deliveryFee || 0),
          confirmImmediately: true,
        },
      });
      setCalcResult(null);
      showToast('Confirmed order saved with deterministic decimal billing!');
      void qc.invalidateQueries({ queryKey: ['orders', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Order creation failed');
    }
  }

  async function assignRiderToOrder(orderId: string, orderNumber: string) {
    try {
      const res = await apiFetch<{ riderPortalPath: string }>(
        `/api/v1/workspaces/${workspace.id}/orders/${orderId}/assign-rider`,
        {
          method: 'POST',
          workspaceId: workspace.id,
          body: { riderId: riders[0]?.id },
        },
      );
      const fullUrl = `${window.location.origin}${res.riderPortalPath}`;
      setRiderLinkModal({ orderNumber, url: fullUrl });
      showToast('Scoped expiring Rider link generated!');
      void qc.invalidateQueries({ queryKey: ['orders', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to assign rider');
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
            Orders & Deterministic Auto-Bill
          </h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Voice/Text → Workspace Rate List Match → Decimal Billing → Scoped Rider Portal → Atomic Khata
          </p>
        </div>
        <a
          href={`${API_URL}/api/v1/workspaces/${workspace.id}/orders/export.csv`}
          target="_blank"
          rel="noreferrer"
          className="px-3.5 py-2 rounded-xl text-xs font-bold border"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
        >
          ⬇️ Export Orders CSV
        </a>
      </div>

      {/* Deterministic Rate-List Auto-Bill Box */}
      <div className="tazko-card p-5 space-y-3">
        <div className="font-bold text-sm">⚡ Voice / Text-to-Order Calculator (Matched strictly to Workspace Rate List)</div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6">
            <input
              className="w-full px-3 py-2 text-sm tazko-input"
              value={orderText}
              onChange={(e) => setOrderText(e.target.value)}
              placeholder="e.g. Do kilo aata, ek kilo chawal aur teen litre oil"
            />
          </div>
          <div className="md:col-span-3">
            <select
              className="w-full px-3 py-2 text-sm tazko-input"
              value={selectedCustomerId || customers[0]?.id || ''}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3 flex gap-2">
            <input
              type="number"
              min="0"
              className="w-24 px-2 py-2 text-sm tazko-input"
              value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
              placeholder="Fee"
              title="Delivery Fee"
            />
            <button
              type="button"
              onClick={calculateAutoBill}
              className="flex-1 px-3 py-2 rounded-xl text-xs font-bold tazko-dukan-cta"
            >
              Calculate Bill
            </button>
          </div>
        </div>

        {calcResult && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2 text-sm">
            {calcResult.matchedItems.map((i, idx) => (
              <div key={idx} className="flex justify-between text-emerald-950">
                <span>
                  {i.quantity} {i.unit} × <strong>{i.name}</strong> (@ {i.unitPrice})
                </span>
                <span className="font-mono font-bold">
                  {workspace.currency} {i.lineTotal}
                </span>
              </div>
            ))}
            {calcResult.unmatchedSegments.length > 0 && (
              <div className="p-2 rounded-lg bg-amber-100 text-amber-900 text-xs">
                ⚠️ Unmatched items (not invented): {calcResult.unmatchedSegments.join(', ')}
              </div>
            )}
            <div className="pt-2 border-t border-emerald-200 flex items-center justify-between">
              <span className="font-extrabold text-emerald-950">
                Subtotal: {workspace.currency} {calcResult.subtotal}
              </span>
              <button
                type="button"
                onClick={createOrderFromCalc}
                disabled={calcResult.matchedItems.length === 0}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-700 text-white hover:bg-emerald-800"
              >
                ✓ Confirm & Create Order
              </button>
            </div>
          </div>
        )}
      </div>

      {riderLinkModal && (
        <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            <div className="font-bold text-indigo-900">🛵 Scoped Mobile Rider Link for {riderLinkModal.orderNumber}</div>
            <div className="font-mono text-indigo-700 break-all mt-1">{riderLinkModal.url}</div>
          </div>
          <div className="flex gap-2">
            <a
              href={riderLinkModal.url}
              target="_blank"
              rel="noreferrer"
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white"
            >
              Open Rider Portal ↗
            </a>
            <button
              type="button"
              onClick={() => setRiderLinkModal(null)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold border border-indigo-300"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Orders Table */}
      <div className="tazko-card overflow-x-auto">
        <table className="w-full text-sm text-left min-w-[740px]">
          <thead className="border-b text-xs uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            <tr>
              <th className="p-3">Order #</th>
              <th className="p-3">Customer</th>
              <th className="p-3">Items</th>
              <th className="p-3">Total / Split</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {orders.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  No orders yet. Calculate a bill above to create your first real PostgreSQL order!
                </td>
              </tr>
            )}
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="p-3 font-mono font-bold text-xs">{o.orderNumber}</td>
                <td className="p-3">
                  <div className="font-bold">{o.customer.name}</div>
                  <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {o.sourceChannel}
                  </div>
                </td>
                <td className="p-3 text-xs">
                  {o.items.map((i, idx) => (
                    <div key={idx}>
                      {i.quantity} {i.unit} {i.name} ({i.lineTotal})
                    </div>
                  ))}
                </td>
                <td className="p-3 font-mono text-xs">
                  <div className="font-bold">
                    {workspace.currency} {o.grandTotal}
                  </div>
                  <div style={{ color: 'var(--text-muted)' }}>
                    Cash: {o.cashCollected} | Udhaar: {o.udhaarAdded}
                  </div>
                </td>
                <td className="p-3">
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                    {o.status}
                  </span>
                  <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {o.paymentStatus}
                  </div>
                </td>
                <td className="p-3 text-right whitespace-nowrap space-x-2">
                  {o.status !== 'DELIVERED' && (
                    <button
                      type="button"
                      onClick={() => assignRiderToOrder(o.id, o.orderNumber)}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      🛵 Assign Rider
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================================
// 2. Udhaar Khata & Polite AI Wasooli
// ============================================================================

export function KhataView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const [entryCustomerId, setEntryCustomerId] = useState('');
  const [entryType, setEntryType] = useState<'PAYMENT_COLLECTION' | 'CREDIT_SALE'>('PAYMENT_COLLECTION');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryNote, setEntryNote] = useState('');
  const [wasooliPreview, setWasooliPreview] = useState<{ customerName: string; messageDraft: string; rtl: boolean } | null>(null);

  const { data } = useQuery({
    queryKey: ['khata', workspace.id],
    queryFn: () =>
      apiFetch<{
        kpis: { totalReceivable: string; collectedToday: string; overLimitCount: number; activeDebtorsCount: number };
        customers: Array<{
          id: string;
          name: string;
          phone: string | null;
          creditLimit: string;
          khataBalance: string;
          creditStatus: string;
        }>;
        recentTransactions: Array<{
          id: string;
          type: string;
          source: string;
          amount: string;
          balanceAfter: string;
          note: string | null;
          createdAt: string;
          customer: { name: string };
        }>;
      }>(`/api/v1/workspaces/${workspace.id}/khata`, { workspaceId: workspace.id }),
  });

  const customers = data?.customers ?? [];

  async function submitKhataTx(e: React.FormEvent) {
    e.preventDefault();
    const custId = entryCustomerId || customers[0]?.id;
    if (!custId || !entryAmount) return;
    try {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/khata/transactions`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: {
          customerId: custId,
          type: entryType,
          amount: Number(entryAmount),
          note: entryNote || undefined,
          source: 'MANUAL',
        },
      });
      setEntryAmount('');
      setEntryNote('');
      showToast('Khata ledger transaction posted atomically!');
      void qc.invalidateQueries({ queryKey: ['khata', workspace.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to post Khata entry');
    }
  }

  async function draftWasooli(customerId: string, language: 'ur' | 'urdu_script' | 'en' = 'ur') {
    try {
      const res = await apiFetch<{ customerName: string; messageDraft: string; rtl: boolean }>(
        `/api/v1/workspaces/${workspace.id}/khata/wasooli-reminder`,
        { method: 'POST', workspaceId: workspace.id, body: { customerId, language } },
      );
      setWasooliPreview(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Wasooli reminder blocked');
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div>
        <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
          📒 Udhaar Khata & Polite AI Wasooli
        </h1>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Immutable decimal credit ledger — zero floating-point drift, idempotent order integration, reversal audit trail
        </p>
      </div>

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="tazko-card p-4 border-l-4 border-l-rose-500">
            <div className="text-xs font-semibold text-rose-700">🔴 Total Lena Hai (Receivable)</div>
            <div className="text-2xl font-extrabold mt-1">
              {workspace.currency} {data.kpis.totalReceivable}
            </div>
          </div>
          <div className="tazko-card p-4 border-l-4 border-l-emerald-500">
            <div className="text-xs font-semibold text-emerald-700">🟢 Aaj Wasool Hua (Collected Today)</div>
            <div className="text-2xl font-extrabold mt-1">
              {workspace.currency} {data.kpis.collectedToday}
            </div>
          </div>
          <div className="tazko-card p-4 border-l-4 border-l-amber-500">
            <div className="text-xs font-semibold text-amber-700">⚠️ Over Credit Limit</div>
            <div className="text-2xl font-extrabold mt-1">{data.kpis.overLimitCount} customers</div>
          </div>
        </div>
      )}

      {/* Record Khata Entry */}
      <form onSubmit={submitKhataTx} className="tazko-card p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold mb-1">Customer</label>
          <select
            className="w-full px-3 py-2 text-sm tazko-input"
            value={entryCustomerId || customers[0]?.id || ''}
            onChange={(e) => setEntryCustomerId(e.target.value)}
          >
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (Bal: {c.khataBalance})
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold mb-1">Type</label>
          <select
            className="w-full px-3 py-2 text-sm tazko-input"
            value={entryType}
            onChange={(e) => setEntryType(e.target.value as 'PAYMENT_COLLECTION' | 'CREDIT_SALE')}
          >
            <option value="PAYMENT_COLLECTION">🟢 Wasooli (Payment)</option>
            <option value="CREDIT_SALE">🔴 Naya Udhaar</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold mb-1">Amount ({workspace.currency})</label>
          <input
            type="number"
            step="0.01"
            min="0.01"
            required
            className="w-full px-3 py-2 text-sm tazko-input"
            value={entryAmount}
            onChange={(e) => setEntryAmount(e.target.value)}
            placeholder="1000"
          />
        </div>
        <div className="md:col-span-3">
          <label className="block text-xs font-semibold mb-1">Note</label>
          <input
            className="w-full px-3 py-2 text-sm tazko-input"
            value={entryNote}
            onChange={(e) => setEntryNote(e.target.value)}
            placeholder="Cash received at counter"
          />
        </div>
        <div className="md:col-span-2">
          <button type="submit" className="w-full py-2 rounded-xl text-xs font-bold tazko-dukan-cta">
            Post Entry
          </button>
        </div>
      </form>

      {wasooliPreview && (
        <div className="tazko-card p-4 bg-emerald-50 border-emerald-200 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm text-emerald-900">
              🙏 Polite AI Wasooli Draft for {wasooliPreview.customerName} (Requires Human Approval)
            </span>
            <button type="button" onClick={() => setWasooliPreview(null)} className="text-xs font-bold">
              ✕ Close
            </button>
          </div>
          <pre
            dir={wasooliPreview.rtl ? 'rtl' : 'ltr'}
            className="p-3 rounded-xl bg-white border border-emerald-200 text-sm whitespace-pre-wrap font-sans"
          >
            {wasooliPreview.messageDraft}
          </pre>
        </div>
      )}

      {/* Customer Ledger Table */}
      <div className="tazko-card overflow-x-auto">
        <table className="w-full text-sm text-left min-w-[680px]">
          <thead className="border-b text-xs uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            <tr>
              <th className="p-3">Customer</th>
              <th className="p-3">Balance</th>
              <th className="p-3">Credit Limit</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Polite Wasooli</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {customers.map((c) => (
              <tr key={c.id}>
                <td className="p-3">
                  <div className="font-bold">{c.name}</div>
                  <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {c.phone ?? '—'}
                  </div>
                </td>
                <td className="p-3 font-mono font-bold text-rose-600">
                  {workspace.currency} {c.khataBalance}
                </td>
                <td className="p-3 font-mono text-xs">
                  {workspace.currency} {c.creditLimit}
                </td>
                <td className="p-3">
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-800">
                    {c.creditStatus}
                  </span>
                </td>
                <td className="p-3 text-right space-x-1.5">
                  <button
                    type="button"
                    onClick={() => draftWasooli(c.id, 'ur')}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-50 text-indigo-700"
                  >
                    🙏 Roman Urdu
                  </button>
                  <button
                    type="button"
                    onClick={() => draftWasooli(c.id, 'urdu_script')}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-800"
                  >
                    اردو
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================================
// 3. Shop Rate List CRUD
// ============================================================================

export function RateListView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();

  const [name, setName] = useState('');
  const [unit, setUnit] = useState('kg');
  const [unitPrice, setUnitPrice] = useState('');
  const [aliases, setAliases] = useState('');

  const { data } = useQuery({
    queryKey: ['rate-list', workspace.id],
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: string; name: string; category: string; unit: string; unitPrice: string; aliases: string[]; active: boolean }>;
      }>(`/api/v1/workspaces/${workspace.id}/rate-list`, { workspaceId: workspace.id }),
  });

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch(`/api/v1/workspaces/${workspace.id}/rate-list`, {
      method: 'POST',
      workspaceId: workspace.id,
      body: {
        name,
        unit,
        unitPrice: Number(unitPrice),
        aliases: aliases
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean),
      },
    });
    setName('');
    setUnitPrice('');
    setAliases('');
    showToast('Product added to Workspace Rate List!');
    void qc.invalidateQueries({ queryKey: ['rate-list', workspace.id] });
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
        📋 Shop Rate List & Multilingual Aliases
      </h1>

      <form onSubmit={addItem} className="tazko-card p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-3">
          <label className="block text-xs font-semibold mb-1">Product Name</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Desi Ghee" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold mb-1">Unit</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={unit} onChange={(e) => setUnit(e.target.value)} required />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold mb-1">Price ({workspace.currency})</label>
          <input type="number" step="0.01" className="w-full px-3 py-2 text-sm tazko-input" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} required />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-xs font-semibold mb-1">Voice Aliases (comma-separated)</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="ghee, asli ghee, گھی" />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" className="w-full py-2 rounded-xl text-xs font-bold tazko-dukan-cta">
            + Add Item
          </button>
        </div>
      </form>

      <div className="tazko-card overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b text-xs uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            <tr>
              <th className="p-3">Product</th>
              <th className="p-3">Unit</th>
              <th className="p-3">Rate</th>
              <th className="p-3">Voice / Text Aliases</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {(data?.items ?? []).map((item) => (
              <tr key={item.id}>
                <td className="p-3 font-bold">{item.name}</td>
                <td className="p-3 text-xs">{item.unit}</td>
                <td className="p-3 font-mono font-bold text-emerald-700">
                  {workspace.currency} {item.unitPrice}
                </td>
                <td className="p-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {item.aliases.join(', ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================================
// 4. Rider Management
// ============================================================================

export function RidersView({ workspace }: { workspace: WorkspaceSummary }) {
  const { showToast } = useUiStore();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicleInfo, setVehicleInfo] = useState('');

  const { data } = useQuery({
    queryKey: ['riders', workspace.id],
    queryFn: () =>
      apiFetch<{ riders: Array<{ id: string; name: string; phone: string; vehicleInfo: string | null; _count: { orders: number } }> }>(
        `/api/v1/workspaces/${workspace.id}/riders`,
        { workspaceId: workspace.id },
      ),
  });

  async function addRider(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch(`/api/v1/workspaces/${workspace.id}/riders`, {
      method: 'POST',
      workspaceId: workspace.id,
      body: { name, phone, vehicleInfo: vehicleInfo || undefined },
    });
    setName('');
    setPhone('');
    setVehicleInfo('');
    showToast('Rider added!');
    void qc.invalidateQueries({ queryKey: ['riders', workspace.id] });
  }

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <h1 className="text-xl font-extrabold" style={{ fontFamily: 'var(--font-display)' }}>
        🛵 Rider Management
      </h1>
      <form onSubmit={addRider} className="tazko-card p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-4">
          <label className="block text-xs font-semibold mb-1">Rider Name</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Imran Rider" />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-xs font-semibold mb-1">Phone</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="+92 300 0000150" />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-xs font-semibold mb-1">Vehicle</label>
          <input className="w-full px-3 py-2 text-sm tazko-input" value={vehicleInfo} onChange={(e) => setVehicleInfo(e.target.value)} placeholder="Honda 125" />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" className="w-full py-2 rounded-xl text-xs font-bold tazko-dukan-cta">
            + Add Rider
          </button>
        </div>
      </form>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {(data?.riders ?? []).map((r) => (
          <div key={r.id} className="tazko-card p-4 flex items-center justify-between">
            <div>
              <div className="font-bold">{r.name}</div>
              <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {r.phone} • {r.vehicleInfo ?? 'Bike'}
              </div>
            </div>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700">
              {r._count.orders} orders
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
