'use client';

import { API_URL, apiFetch } from '@/lib/api';
import { getDukanCopy } from '@/lib/dukanCopy';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

interface PulseSnapshot {
  workspaceName: string;
  currency: string;
  salesToday: string;
  cashReceiptsToday: string;
  digitalReceiptsToday: string;
  verifiedPaymentsToday: string;
  unverifiedPaymentClaimsCount: number;
  suspiciousReceiptsCount: number;
  pendingCustomerUdhaar: string;
  supplierPayablesByCurrency: Record<string, string>;
  unreadConversationsCount: number;
  pendingOrdersCount: number;
  lowStockCount: number;
  marginAlertsCount: number;
  reorderOpportunitiesCount: number;
  openQuotationsCount: number;
  openInvoicesCount: number;
  pendingApprovalsCount: number;
  latestCashSettlement: {
    settlementDate: string;
    varianceStatus: string;
    varianceAmount: string;
    actualCashCounted: string;
  } | null;
}

/**
 * Dukan Aaj / Business Pulse Strip (strictly enforces MAX 2 visible proactive action cards on Dukan Aaj!)
 */
export function BusinessPulseStrip({
  workspace,
  onOpenVoice,
  onNavigate,
}: {
  workspace: WorkspaceSummary;
  onOpenVoice?: () => void;
  onNavigate?: (view: string) => void;
}) {
  const { language } = useUiStore();
  const copy = getDukanCopy(language);
  const { data: pulse } = useQuery({
    queryKey: ['nextgen-pulse', workspace.id],
    queryFn: () => apiFetch<PulseSnapshot>(`/api/v1/workspaces/${workspace.id}/nextgen/pulse`, { workspaceId: workspace.id }),
    staleTime: 15_000,
  });

  if (!pulse) return null;

  const isDukan = workspace.mode === 'DUKAN';
  const cur = pulse.currency;

  // Build prioritized proactive action cards — STRICTLY capped at 2 in Dukan Mode (Anti-Bloat UX Constitution!)
  const candidates: Array<{ id: string; severity: 'RED' | 'AMBER' | 'GREEN'; title: string; detail: string; actionLabel: string; target: string }> = [];
  if (pulse.suspiciousReceiptsCount > 0 || pulse.unverifiedPaymentClaimsCount > 0) {
    candidates.push({
      id: 'pay-shield',
      severity: pulse.suspiciousReceiptsCount > 0 ? 'RED' : 'AMBER',
      title:
        pulse.suspiciousReceiptsCount > 0
          ? `🚨 ${pulse.suspiciousReceiptsCount} Suspicious Receipt Flagged`
          : `🛡️ ${pulse.unverifiedPaymentClaimsCount} Unverified Payment Claim(s)`,
      detail: 'Verify against bank app or email alert before confirming order paid.',
      actionLabel: isDukan ? 'Check Payment' : 'Open Payment Shield',
      target: isDukan ? 'orders' : 'nextgen',
    });
  }
  if (pulse.lowStockCount > 0 || pulse.marginAlertsCount > 0) {
    candidates.push({
      id: 'stock-margin',
      severity: 'AMBER',
      title: `📦 ${pulse.lowStockCount} Low Stock · ${pulse.marginAlertsCount} Margin Alert(s)`,
      detail: 'Review stock levels or supplier cost changes before losing margin.',
      actionLabel: isDukan ? 'Dukan Dekhein' : 'Open Inventory & Suppliers',
      target: isDukan ? 'dukan_hub' : 'nextgen',
    });
  }
  if (candidates.length < 2 && pulse.unreadConversationsCount > 0) {
    candidates.push({
      id: 'unread-msgs',
      severity: 'AMBER',
      title: `💬 ${pulse.unreadConversationsCount} Unread Customer Chat(s)`,
      detail: 'Reply or draft responses in Unified Messages.',
      actionLabel: isDukan ? 'Messages Kholein' : 'Open Inbox',
      target: 'inbox',
    });
  }
  if (candidates.length < 2) {
    candidates.push({
      id: 'shaam-hisab',
      severity: 'GREEN',
      title: `🌙 ${copy.shaamKaHisab}`,
      detail: pulse.latestCashSettlement
        ? `Last closing (${pulse.latestCashSettlement.settlementDate}): ${pulse.latestCashSettlement.varianceStatus}`
        : 'Close today’s cash drawer and separate rider cash cleanly.',
      actionLabel: isDukan ? 'Hisab Close Karein' : 'Open Cash Closing',
      target: isDukan ? 'dukan_hub' : 'nextgen',
    });
  }

  const visibleActionCards = candidates.slice(0, 2);

  function readSummaryAloud() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !pulse) return;
    const text =
      language === 'en'
        ? `Today's sales are ${cur} ${pulse.salesToday}, verified payments ${cur} ${pulse.verifiedPaymentsToday}, pending customer credit ${cur} ${pulse.pendingCustomerUdhaar}, and ${pulse.pendingOrdersCount} pending orders.`
        : `Aaj ki sales ${cur} ${pulse.salesToday} hain, verified payments ${cur} ${pulse.verifiedPaymentsToday} hain, customer udhaar ${cur} ${pulse.pendingCustomerUdhaar} hai, aur ${pulse.pendingOrdersCount} orders pending hain.`;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = language === 'en' ? 'en-US' : 'ur-PK';
    window.speechSynthesis.speak(u);
  }

  return (
    <div data-testid="business-pulse-strip" className="space-y-3">
      {/* Traffic-Light Business Pulse Row */}
      <div className="tazko-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-extrabold">⚡ {isDukan ? 'Aaj Ki Dukan Pulse' : 'Business Pulse — Live Financial & Ops Health'}</div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Verified deterministic numbers · Zero invented estimates
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={readSummaryAloud}
              className="px-3 py-1.5 rounded-xl border text-xs font-bold hover:border-indigo-400"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              🔊 {copy.readAloud}
            </button>
            {onOpenVoice && (
              <button
                type="button"
                onClick={onOpenVoice}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold hover:bg-emerald-700"
              >
                🎙️ {copy.voiceCta}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-3 rounded-xl border bg-emerald-50/70 border-emerald-200 text-emerald-950">
            <div className="text-[10px] font-bold uppercase">🟢 Verified Payments Today</div>
            <div className="text-base font-extrabold mt-0.5">{cur} {pulse.verifiedPaymentsToday}</div>
            <div className="text-[10px] opacity-80">Sales: {cur} {pulse.salesToday}</div>
          </div>
          <div
            className={`p-3 rounded-xl border ${
              pulse.suspiciousReceiptsCount > 0
                ? 'bg-rose-50 border-rose-300 text-rose-950'
                : pulse.unverifiedPaymentClaimsCount > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            <div className="text-[10px] font-bold uppercase">
              {pulse.suspiciousReceiptsCount > 0 ? '🔴 Payment Shield Alert' : '🟡 Unverified Claims'}
            </div>
            <div className="text-base font-extrabold mt-0.5">{pulse.unverifiedPaymentClaimsCount} pending</div>
            <div className="text-[10px] opacity-80">{pulse.suspiciousReceiptsCount} suspicious</div>
          </div>
          <div className="p-3 rounded-xl border bg-indigo-50/70 border-indigo-200 text-indigo-950">
            <div className="text-[10px] font-bold uppercase">📒 Customer Udhaar</div>
            <div className="text-base font-extrabold mt-0.5">{cur} {pulse.pendingCustomerUdhaar}</div>
            <div className="text-[10px] opacity-80">{pulse.reorderOpportunitiesCount} reorder suggestions</div>
          </div>
          <div className="p-3 rounded-xl border bg-amber-50/70 border-amber-200 text-amber-950">
            <div className="text-[10px] font-bold uppercase">🏭 Suppliers &amp; Stock</div>
            <div className="text-base font-extrabold mt-0.5">
              {Object.entries(pulse.supplierPayablesByCurrency)
                .map(([c, v]) => `${c} ${v}`)
                .join(' · ') || `${cur} 0.00`}
            </div>
            <div className="text-[10px] opacity-80">
              {pulse.lowStockCount} low stock · {pulse.marginAlertsCount} margin alerts
            </div>
          </div>
        </div>
      </div>

      {/* MAX 2 Proactive Action Cards */}
      <div data-testid="proactive-action-cards" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {visibleActionCards.map((c) => (
          <div
            key={c.id}
            data-testid="proactive-action-card"
            className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
              c.severity === 'RED'
                ? 'bg-rose-50 border-rose-300 text-rose-950'
                : c.severity === 'AMBER'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-950'
            }`}
          >
            <div className="min-w-0">
              <div className="font-extrabold text-xs sm:text-sm">{c.title}</div>
              <div className="text-[11px] opacity-85 mt-0.5">{c.detail}</div>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(c.target)}
                className="px-3 py-2 rounded-xl bg-white/90 border text-xs font-extrabold whitespace-nowrap shrink-0 shadow-xs"
              >
                {c.actionLabel}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Full Next-Gen Command Hub (used cleanly as "Dukan" tab #5 in Dukan Mode and "Commerce & Cash OS" in Business Pro!)
 */
export function NextGenCommandHub({
  workspace,
  initialSection = 'payments',
}: {
  workspace: WorkspaceSummary;
  initialSection?: 'payments' | 'cash' | 'suppliers' | 'inventory' | 'quotes' | 'passbook' | 'boss';
}) {
  const qc = useQueryClient();
  const { showToast } = useUiStore();
  const [section, setSection] = useState(initialSection);

  // Shared customers & rate list for selectors
  const { data: custData } = useQuery({
    queryKey: ['contacts', workspace.id],
    queryFn: () =>
      apiFetch<{ customers: Array<{ id: string; name: string; phone: string | null; khataBalance: string }> }>(
        `/api/v1/workspaces/${workspace.id}/customers`,
        { workspaceId: workspace.id },
      ),
  });
  const customers = custData?.customers ?? [];

  const { data: paymentsData } = useQuery({
    queryKey: ['ng-payments', workspace.id],
    enabled: section === 'payments',
    queryFn: () =>
      apiFetch<{
        payments: Array<{
          id: string;
          amount: string;
          currency: string;
          method: string;
          evidenceStatus: string;
          externalReference: string | null;
          riskScore: number;
          riskExplanation: string | null;
          customer: { name: string };
        }>;
        evidence: Array<{ id: string; source: string; senderAddress: string | null; amount: string; currency: string; authenticityStatus: string; remainingAmount: string; rawRef: string | null }>;
      }>(`/api/v1/workspaces/${workspace.id}/finance/payments`, { workspaceId: workspace.id }),
  });

  const { data: cashPreview } = useQuery({
    queryKey: ['ng-cash-preview', workspace.id],
    enabled: section === 'cash',
    queryFn: () =>
      apiFetch<{
        settlementDate: string;
        currency: string;
        openingCash: string;
        counterCashSales: string;
        cashCollections: string;
        riderCashCollected: string;
        riderCashHandedOver: string;
        riderCashPendingHandover: string;
        cashExpenses: string;
        digitalPaymentsTotal: string;
        expectedCashInDrawer: string;
      }>(`/api/v1/workspaces/${workspace.id}/finance/cash-settlement/preview`, { workspaceId: workspace.id }),
  });

  const { data: cashHistory } = useQuery({
    queryKey: ['ng-cash-history', workspace.id],
    enabled: section === 'cash',
    queryFn: () =>
      apiFetch<{ settlements: Array<{ id: string; settlementDate: string; expectedCashInDrawer: string; actualCashCounted: string; varianceAmount: string; varianceStatus: string; currency: string }> }>(
        `/api/v1/workspaces/${workspace.id}/finance/cash-settlements`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: suppliersData } = useQuery({
    queryKey: ['ng-suppliers', workspace.id],
    enabled: section === 'suppliers',
    queryFn: () =>
      apiFetch<{
        suppliers: Array<{ id: string; name: string; phone: string | null; currency: string; payableBalance: string }>;
        payablesByCurrency: Record<string, string>;
      }>(`/api/v1/workspaces/${workspace.id}/finance/suppliers`, { workspaceId: workspace.id }),
  });

  const { data: marginData } = useQuery({
    queryKey: ['ng-margins', workspace.id],
    enabled: section === 'suppliers',
    queryFn: () =>
      apiFetch<{
        alerts: Array<{ rateListItemId: string; name: string; costPrice: string; sellingPrice: string; grossMarginPct: string; suggestedSellingPrice: string }>;
      }>(`/api/v1/workspaces/${workspace.id}/finance/margin-alerts`, { workspaceId: workspace.id }),
  });

  const { data: invData } = useQuery({
    queryKey: ['ng-inventory', workspace.id],
    enabled: section === 'inventory' || section === 'quotes',
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          name: string;
          unit: string;
          unitPrice: string;
          stockQty: string;
          reservedQty: string;
          availableQty: string;
          isLowStock: boolean;
          trackInventory: boolean;
          approvedAliases: Array<{ id: string; alias: string }>;
        }>;
        lowStockCount: number;
      }>(`/api/v1/workspaces/${workspace.id}/nextgen/inventory`, { workspaceId: workspace.id }),
  });

  const { data: quotesData } = useQuery({
    queryKey: ['ng-quotes', workspace.id],
    enabled: section === 'quotes',
    queryFn: () =>
      apiFetch<{
        quotations: Array<{ id: string; quoteNumber: string; status: string; grandTotal: string; currency: string; customer: { name: string } }>;
        invoices: Array<{ id: string; invoiceNumber: string; status: string; grandTotal: string; balanceDue: string; currency: string; customer: { name: string } }>;
      }>(`/api/v1/workspaces/${workspace.id}/nextgen/quotations-invoices`, { workspaceId: workspace.id }),
  });

  const { data: passbookData } = useQuery({
    queryKey: ['ng-passbooks', workspace.id],
    enabled: section === 'passbook',
    queryFn: () =>
      apiFetch<{ links: Array<{ id: string; scopeType: string; status: string; expiresAt: string; disputeReason: string | null; customer: { name: string; khataBalance: string } }> }>(
        `/api/v1/workspaces/${workspace.id}/nextgen/mutual-ledger/links`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: bossData } = useQuery({
    queryKey: ['ng-boss', workspace.id],
    enabled: section === 'boss',
    queryFn: () =>
      apiFetch<{ bindings: Array<{ id: string; channel: string; externalSenderId: string; status: string; displayLabel: string | null }> }>(
        `/api/v1/workspaces/${workspace.id}/nextgen/boss/bindings`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: radarData } = useQuery({
    queryKey: ['ng-radar', workspace.id],
    enabled: section === 'boss',
    queryFn: () =>
      apiFetch<{ opportunities: Array<{ customerId: string; customerName: string; averageIntervalDays: number; daysSinceLastOrder: number; usualItems: string[]; suggestionNote: string }> }>(
        `/api/v1/workspaces/${workspace.id}/nextgen/radar/reorders`,
        { workspaceId: workspace.id },
      ),
  });

  const { data: wasooliData } = useQuery({
    queryKey: ['ng-wasooli', workspace.id],
    enabled: section === 'boss' || section === 'passbook',
    queryFn: () =>
      apiFetch<{ candidates: Array<{ customerId: string; customerName: string; outstandingBalance: string; recommendation: string; wasooliOptOut: boolean }> }>(
        `/api/v1/workspaces/${workspace.id}/nextgen/radar/wasooli`,
        { workspaceId: workspace.id },
      ),
  });

  // Form states
  const [payCustId, setPayCustId] = useState('');
  const [payAmt, setPayAmt] = useState('1500');
  const [payRef, setPayRef] = useState('');
  const [payMethod, setPayMethod] = useState<'BANK_TRANSFER' | 'EASYPAISA' | 'JAZZCASH' | 'CASH'>('EASYPAISA');
  const [countedCash, setCountedCash] = useState('');
  const [supName, setSupName] = useState('');
  const [supCurrency, setSupCurrency] = useState(workspace.currency || 'PKR');
  const [stockItemId, setStockItemId] = useState('');
  const [stockQty, setStockQty] = useState('25');
  const [aliasText, setAliasText] = useState('');
  const [quoteCustId, setQuoteCustId] = useState('');
  const [quoteItemId, setQuoteItemId] = useState('');
  const [quoteQty, setQuoteQty] = useState('2');
  const [passbookCustId, setPassbookCustId] = useState('');
  const [createdPassbookUrl, setCreatedPassbookUrl] = useState<string | null>(null);
  const [bossSender, setBossSender] = useState('');
  const [bossChannel, setBossChannel] = useState<'WHATSAPP' | 'TELEGRAM'>('WHATSAPP');
  const [bossCode, setBossCode] = useState<string | null>(null);

  const shopOrderUrl = typeof window !== 'undefined' ? `${window.location.origin}/shop/${workspace.slug}` : `/shop/${workspace.slug}`;

  const sections: Array<{ id: typeof section; label: string; icon: string }> = [
    { id: 'payments', label: 'Payment Shield', icon: '🛡️' },
    { id: 'cash', label: 'Shaam Ka Hisab', icon: '🌙' },
    { id: 'suppliers', label: 'Suppliers & Margin', icon: '🏭' },
    { id: 'inventory', label: 'Inventory & Aliases', icon: '📦' },
    { id: 'quotes', label: 'Quotes & Invoices', icon: '📄' },
    { id: 'passbook', label: 'Passbook & Shop Link', icon: '🔗' },
    { id: 'boss', label: 'Boss & Radar', icon: '🤖' },
  ];

  return (
    <div className="space-y-4">
      {/* Sub-Section Pills */}
      <div className="flex flex-wrap gap-1.5">
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition ${
              section === s.id ? 'bg-indigo-600 text-white border-indigo-600' : ''
            }`}
            style={section === s.id ? undefined : { background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {s.icon} {s.label}
          </button>
        ))}
      </div>

      {/* 1. Payment Shield (4-Layer) */}
      {section === 'payments' && (
        <div className="tazko-card p-4 space-y-4">
          <div>
            <h3 className="font-extrabold text-sm">🛡️ Four-Layer Payment Proof Verification Shield</h3>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Duplicate SHA-256 &amp; perceptual checks, business validation, editing-tool indicators, and independent bank email corroboration (never auto-verifies screenshots!).
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <select className="px-2.5 py-2 text-xs tazko-input" value={payCustId} onChange={(e) => setPayCustId(e.target.value)}>
              <option value="">Select Customer...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input className="px-2.5 py-2 text-xs tazko-input" value={payAmt} onChange={(e) => setPayAmt(e.target.value)} placeholder="Amount" />
            <input className="px-2.5 py-2 text-xs tazko-input" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="TID / Ref #" />
            <select className="px-2.5 py-2 text-xs tazko-input" value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
              <option value="EASYPAISA">Easypaisa</option>
              <option value="JAZZCASH">JazzCash</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CASH">Cash</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                const cid = payCustId || customers[0]?.id;
                if (!cid) return;
                await apiFetch(`/api/v1/workspaces/${workspace.id}/finance/payments/verify-proof`, {
                  method: 'POST',
                  workspaceId: workspace.id,
                  body: { customerId: cid, amount: payAmt, method: payMethod, externalReference: payRef || undefined },
                });
                setPayRef('');
                void qc.invalidateQueries({ queryKey: ['ng-payments', workspace.id] });
                void qc.invalidateQueries({ queryKey: ['nextgen-pulse', workspace.id] });
                showToast('Payment proof evaluated through 4-Layer Shield!');
              }}
              className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold"
            >
              Evaluate Proof
            </button>
          </div>

          <div className="space-y-2">
            {(paymentsData?.payments ?? []).map((p) => (
              <div key={p.id} className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="min-w-0">
                  <div className="font-bold">
                    {p.customer.name} — {p.currency} {p.amount} ({p.method}){p.externalReference ? ` · Ref: ${p.externalReference}` : ''}
                  </div>
                  <div className="text-[11px] opacity-80">{p.riskExplanation}</div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      p.evidenceStatus === 'SUSPICIOUS'
                        ? 'bg-rose-100 text-rose-800'
                        : p.evidenceStatus === 'MANUALLY_CONFIRMED' || p.evidenceStatus === 'PROVIDER_VERIFIED' || p.evidenceStatus === 'BANK_EMAIL_CORROBORATED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {p.evidenceStatus} (Risk {p.riskScore})
                  </span>
                  {['CLAIMED_UNVERIFIED', 'SUSPICIOUS', 'BANK_EMAIL_CORROBORATED'].includes(p.evidenceStatus) && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/workspaces/${workspace.id}/finance/payments/${p.id}/confirm`, {
                            method: 'POST',
                            workspaceId: workspace.id,
                            body: { verificationMode: 'MANUALLY_CONFIRMED' },
                          });
                          void qc.invalidateQueries({ queryKey: ['ng-payments', workspace.id] });
                          void qc.invalidateQueries({ queryKey: ['nextgen-pulse', workspace.id] });
                          showToast('Payment manually confirmed & allocated!');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        ✓ Confirm
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/v1/workspaces/${workspace.id}/finance/payments/${p.id}/reject`, {
                            method: 'POST',
                            workspaceId: workspace.id,
                            body: { reason: 'Not found in bank app' },
                          });
                          void qc.invalidateQueries({ queryKey: ['ng-payments', workspace.id] });
                          showToast('Payment rejected');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold"
                      >
                        ✕ Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Shaam Ka Hisab (Daily Cash Settlement) */}
      {section === 'cash' && (
        <div className="tazko-card p-4 space-y-4">
          <h3 className="font-extrabold text-sm">🌙 Shaam Ka Hisab — Daily Cash Settlement</h3>
          {cashPreview && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded-xl border">Opening Cash: <strong>{cashPreview.currency} {cashPreview.openingCash}</strong></div>
              <div className="p-2.5 rounded-xl border">Counter Sales: <strong>{cashPreview.currency} {cashPreview.counterCashSales}</strong></div>
              <div className="p-2.5 rounded-xl border">Rider Handover: <strong>{cashPreview.currency} {cashPreview.riderCashHandedOver}</strong> <span className="text-[10px] opacity-70">(Pending: {cashPreview.riderCashPendingHandover})</span></div>
              <div className="p-2.5 rounded-xl border bg-indigo-50 text-indigo-950 font-bold">Expected Drawer: {cashPreview.currency} {cashPreview.expectedCashInDrawer}</div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <input
              className="px-3 py-2 text-xs tazko-input flex-1 min-w-[180px]"
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              placeholder={`Actual cash counted in drawer (${workspace.currency})`}
            />
            <button
              type="button"
              onClick={async () => {
                if (!countedCash.trim()) return;
                const res = await apiFetch<{ summary: { varianceStatus: string; varianceAmount: string } }>(
                  `/api/v1/workspaces/${workspace.id}/finance/cash-settlement/close`,
                  { method: 'POST', workspaceId: workspace.id, body: { actualCashCounted: countedCash } },
                );
                setCountedCash('');
                void qc.invalidateQueries({ queryKey: ['ng-cash-history', workspace.id] });
                void qc.invalidateQueries({ queryKey: ['nextgen-pulse', workspace.id] });
                showToast(`Shaam Ka Hisab Closed: ${res.summary.varianceStatus} (${res.summary.varianceAmount})`);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold"
            >
              ✓ Close Shaam Ka Hisab
            </button>
          </div>
          <div className="space-y-1.5">
            {(cashHistory?.settlements ?? []).map((s) => (
              <div key={s.id} className="p-2.5 rounded-xl border text-xs flex justify-between items-center">
                <span><strong>{s.settlementDate}</strong> · Expected {s.currency} {s.expectedCashInDrawer} · Counted {s.currency} {s.actualCashCounted}</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.varianceStatus === 'SHORTAGE' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                  {s.varianceStatus} ({s.varianceAmount})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Suppliers & Margin Guard */}
      {section === 'suppliers' && (
        <div className="tazko-card p-4 space-y-4">
          <h3 className="font-extrabold text-sm">🏭 Suppliers Ledger &amp; Margin Guard</h3>
          <div className="flex flex-wrap gap-2">
            <input className="px-3 py-2 text-xs tazko-input flex-1" value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="New Supplier Name (e.g. Punjab Flour Mills)" />
            <input className="px-3 py-2 text-xs tazko-input w-24" value={supCurrency} onChange={(e) => setSupCurrency(e.target.value)} placeholder="PKR" />
            <button
              type="button"
              onClick={async () => {
                if (!supName.trim()) return;
                await apiFetch(`/api/v1/workspaces/${workspace.id}/finance/suppliers`, {
                  method: 'POST',
                  workspaceId: workspace.id,
                  body: { name: supName, currency: supCurrency },
                });
                setSupName('');
                void qc.invalidateQueries({ queryKey: ['ng-suppliers', workspace.id] });
                showToast('Supplier added!');
              }}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold"
            >
              + Add Supplier
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(suppliersData?.suppliers ?? []).map((s) => (
              <div key={s.id} className="p-3 rounded-xl border text-xs flex justify-between items-center">
                <div>
                  <div className="font-bold">{s.name}</div>
                  <div className="text-[11px] opacity-75">{s.phone ?? 'No phone'}</div>
                </div>
                <div className="font-mono font-extrabold text-amber-800">{s.currency} {s.payableBalance}</div>
              </div>
            ))}
          </div>

          {(marginData?.alerts ?? []).length > 0 && (
            <div className="space-y-2 pt-2 border-t">
              <div className="text-xs font-extrabold text-rose-700">⚠️ Margin Guard Alerts (Selling price never auto-changed without your approval)</div>
              {marginData!.alerts.map((a) => (
                <div key={a.rateListItemId} className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs flex justify-between items-center gap-2">
                  <span>
                    <strong>{a.name}</strong>: Cost {a.costPrice} vs Sell {a.sellingPrice} ({a.grossMarginPct}% margin) → Suggested: <strong>{a.suggestedSellingPrice}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/v1/workspaces/${workspace.id}/finance/margin-alerts/${a.rateListItemId}/apply`, {
                        method: 'POST',
                        workspaceId: workspace.id,
                        body: { newSellingPrice: a.suggestedSellingPrice },
                      });
                      void qc.invalidateQueries({ queryKey: ['ng-margins', workspace.id] });
                      showToast(`Updated ${a.name} rate to ${a.suggestedSellingPrice}`);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold whitespace-nowrap"
                  >
                    Approve Rate
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. Smart Inventory Lite & Product Aliases */}
      {section === 'inventory' && (
        <div className="tazko-card p-4 space-y-4">
          <h3 className="font-extrabold text-sm">📦 Smart Inventory Lite &amp; Product Alias Intelligence</h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select className="px-2.5 py-2 text-xs tazko-input" value={stockItemId} onChange={(e) => setStockItemId(e.target.value)}>
              <option value="">Select Product...</option>
              {(invData?.items ?? []).map((i) => (
                <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>
              ))}
            </select>
            <input className="px-2.5 py-2 text-xs tazko-input" value={stockQty} onChange={(e) => setStockQty(e.target.value)} placeholder="Qty (e.g. 25)" />
            <button
              type="button"
              onClick={async () => {
                const pid = stockItemId || invData?.items[0]?.id;
                if (!pid) return;
                await apiFetch(`/api/v1/workspaces/${workspace.id}/nextgen/inventory/movements`, {
                  method: 'POST',
                  workspaceId: workspace.id,
                  body: { rateListItemId: pid, movementType: 'STOCK_IN', quantity: stockQty, note: 'Stock restock' },
                });
                void qc.invalidateQueries({ queryKey: ['ng-inventory', workspace.id] });
                showToast('Stock updated with immutable movement record!');
              }}
              className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold"
            >
              + Stock In
            </button>
            <div className="flex gap-1">
              <input className="px-2 py-2 text-xs tazko-input flex-1" value={aliasText} onChange={(e) => setAliasText(e.target.value)} placeholder="Alias (e.g. chini)" />
              <button
                type="button"
                onClick={async () => {
                  const pid = stockItemId || invData?.items[0]?.id;
                  if (!pid || !aliasText.trim()) return;
                  await apiFetch(`/api/v1/workspaces/${workspace.id}/nextgen/aliases`, {
                    method: 'POST',
                    workspaceId: workspace.id,
                    body: { rateListItemId: pid, alias: aliasText.trim(), autoApprove: true },
                  });
                  setAliasText('');
                  void qc.invalidateQueries({ queryKey: ['ng-inventory', workspace.id] });
                  showToast('Approved product alias saved!');
                }}
                className="px-2.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
              >
                + Alias
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(invData?.items ?? []).map((i) => (
              <div key={i.id} className="p-3 rounded-xl border text-xs flex justify-between items-center gap-2">
                <div>
                  <div className="font-bold">{i.name} ({workspace.currency} {i.unitPrice}/{i.unit})</div>
                  <div className="text-[11px] opacity-80">
                    Available: <strong>{i.availableQty}</strong> (Stock {i.stockQty} · Reserved {i.reservedQty})
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${i.isLowStock ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                  {i.isLowStock ? 'LOW STOCK' : i.trackInventory ? 'IN STOCK' : 'UNTRACKED'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Smart Quotations & Invoices */}
      {section === 'quotes' && (
        <div className="tazko-card p-4 space-y-4">
          <h3 className="font-extrabold text-sm">📄 Smart Quotations &amp; Invoices (Deterministic Totals + PDF)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select className="px-2.5 py-2 text-xs tazko-input" value={quoteCustId} onChange={(e) => setQuoteCustId(e.target.value)}>
              <option value="">Customer...</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="px-2.5 py-2 text-xs tazko-input" value={quoteItemId} onChange={(e) => setQuoteItemId(e.target.value)}>
              <option value="">Product...</option>
              {(invData?.items ?? []).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unitPrice})</option>)}
            </select>
            <input className="px-2.5 py-2 text-xs tazko-input" value={quoteQty} onChange={(e) => setQuoteQty(e.target.value)} placeholder="Qty" />
            <button
              type="button"
              onClick={async () => {
                const cid = quoteCustId || customers[0]?.id;
                const prod = (invData?.items ?? []).find((x) => x.id === quoteItemId) ?? invData?.items[0];
                if (!cid || !prod) return;
                await apiFetch(`/api/v1/workspaces/${workspace.id}/nextgen/quotations`, {
                  method: 'POST',
                  workspaceId: workspace.id,
                  body: {
                    customerId: cid,
                    items: [{ rateListItemId: prod.id, name: prod.name, unit: prod.unit, quantity: quoteQty, unitPrice: prod.unitPrice }],
                  },
                });
                void qc.invalidateQueries({ queryKey: ['ng-quotes', workspace.id] });
                showToast('Quotation created!');
              }}
              className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold"
            >
              + Create Quotation
            </button>
          </div>

          <div className="space-y-2">
            {(quotesData?.quotations ?? []).map((q) => (
              <div key={q.id} className="p-2.5 rounded-xl border text-xs flex flex-wrap justify-between items-center gap-2">
                <span><strong>{q.quoteNumber}</strong> · {q.customer.name} · {q.currency} {q.grandTotal} ({q.status})</span>
                <div className="flex gap-1.5">
                  {q.status !== 'CONVERTED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/v1/workspaces/${workspace.id}/nextgen/quotations/${q.id}/convert`, {
                          method: 'POST',
                          workspaceId: workspace.id,
                          body: { createOrder: true },
                        });
                        void qc.invalidateQueries({ queryKey: ['ng-quotes', workspace.id] });
                        showToast('Converted to Order & Invoice!');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                    >
                      Convert → Invoice
                    </button>
                  )}
                  <a
                    href={`${API_URL}/api/v1/workspaces/${workspace.id}/nextgen/quotations/${q.id}/pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 rounded-lg border font-bold"
                  >
                    PDF
                  </a>
                </div>
              </div>
            ))}
            {(quotesData?.invoices ?? []).map((inv) => (
              <div key={inv.id} className="p-2.5 rounded-xl bg-emerald-50/60 border border-emerald-200 text-xs flex flex-wrap justify-between items-center gap-2">
                <span><strong>{inv.invoiceNumber}</strong> · {inv.customer.name} · Total {inv.currency} {inv.grandTotal} · Due {inv.balanceDue} ({inv.status})</span>
                <a
                  href={`${API_URL}/api/v1/workspaces/${workspace.id}/nextgen/invoices/${inv.id}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg bg-white border font-bold"
                >
                  Invoice PDF
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. Mutual Trust Ledger Passbook Links & Customer Digital Ordering Link */}
      {section === 'passbook' && (
        <div className="tazko-card p-4 space-y-4">
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <div className="font-extrabold text-emerald-900">🛒 Customer Digital Ordering Link (No App Needed)</div>
              <div className="font-mono text-[11px] text-emerald-800">{shopOrderUrl}</div>
            </div>
            <a href={shopOrderUrl} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold">
              Open Ordering Page ↗
            </a>
          </div>

          <h3 className="font-extrabold text-sm">🔗 Mutual Trust Ledger (Customer Confirm / Dispute Passbook)</h3>
          <div className="flex flex-wrap gap-2">
            <select className="px-3 py-2 text-xs tazko-input flex-1" value={passbookCustId} onChange={(e) => setPassbookCustId(e.target.value)}>
              <option value="">Select Customer for Scoped Passbook Link...</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name} (Khata {c.khataBalance})</option>)}
            </select>
            <button
              type="button"
              onClick={async () => {
                const cid = passbookCustId || customers[0]?.id;
                if (!cid) return;
                const res = await apiFetch<{ publicPath: string }>(
                  `/api/v1/workspaces/${workspace.id}/nextgen/mutual-ledger/links`,
                  { method: 'POST', workspaceId: workspace.id, body: { customerId: cid, scopeType: 'STATEMENT' } },
                );
                setCreatedPassbookUrl(`${window.location.origin}${res.publicPath}`);
                void qc.invalidateQueries({ queryKey: ['ng-passbooks', workspace.id] });
                showToast('Secure opaque Mutual Ledger passbook link created!');
              }}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold"
            >
              + Generate Passbook Link
            </button>
          </div>
          {createdPassbookUrl && (
            <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs flex justify-between items-center gap-2">
              <span className="font-mono truncate">{createdPassbookUrl}</span>
              <a href={createdPassbookUrl} target="_blank" rel="noreferrer" className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold shrink-0">
                Open ↗
              </a>
            </div>
          )}
          <div className="space-y-1.5">
            {(passbookData?.links ?? []).map((l) => (
              <div key={l.id} className="p-2.5 rounded-xl border text-xs flex flex-wrap justify-between items-center gap-2">
                <div>
                  <strong>{l.customer.name}</strong> ({l.scopeType}) · Status: <strong>{l.status}</strong>
                  {l.disputeReason && <div className="text-rose-700">⚠️ Dispute: {l.disputeReason}</div>}
                </div>
                <div className="flex gap-1.5">
                  {l.status === 'DISPUTED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/v1/workspaces/${workspace.id}/nextgen/mutual-ledger/links/${l.id}/resolve`, {
                          method: 'POST',
                          workspaceId: workspace.id,
                          body: { resolutionNote: 'Verified and resolved with customer' },
                        });
                        void qc.invalidateQueries({ queryKey: ['ng-passbooks', workspace.id] });
                        showToast('Dispute resolved!');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                    >
                      Resolve
                    </button>
                  )}
                  {l.status !== 'REVOKED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/v1/workspaces/${workspace.id}/nextgen/mutual-ledger/links/${l.id}/revoke`, {
                          method: 'POST',
                          workspaceId: workspace.id,
                        });
                        void qc.invalidateQueries({ queryKey: ['ng-passbooks', workspace.id] });
                        showToast('Link revoked!');
                      }}
                      className="px-2.5 py-1 rounded-lg border font-bold"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 7. Boss on WhatsApp/Telegram, Reorder Radar & Smart Wasooli */}
      {section === 'boss' && (
        <div className="tazko-card p-4 space-y-4">
          <h3 className="font-extrabold text-sm">🤖 Boss on WhatsApp / Telegram (Verified Private Binding)</h3>
          <div className="flex flex-wrap gap-2">
            <select className="px-2.5 py-2 text-xs tazko-input" value={bossChannel} onChange={(e) => setBossChannel(e.target.value as 'WHATSAPP' | 'TELEGRAM')}>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="TELEGRAM">Telegram</option>
            </select>
            <input className="px-3 py-2 text-xs tazko-input flex-1" value={bossSender} onChange={(e) => setBossSender(e.target.value)} placeholder="Owner phone / Telegram chat ID" />
            <button
              type="button"
              onClick={async () => {
                if (!bossSender.trim()) return;
                const res = await apiFetch<{ verificationCode: string }>(
                  `/api/v1/workspaces/${workspace.id}/nextgen/boss/bindings`,
                  { method: 'POST', workspaceId: workspace.id, body: { channel: bossChannel, externalSenderId: bossSender.trim() } },
                );
                setBossCode(res.verificationCode);
                setBossSender('');
                void qc.invalidateQueries({ queryKey: ['ng-boss', workspace.id] });
                showToast('Verification code issued for Boss binding!');
              }}
              className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-extrabold"
            >
              Link Owner Channel
            </button>
          </div>
          {bossCode && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs">
              One-Time Binding Code: <strong className="font-mono text-sm">{bossCode}</strong>
            </div>
          )}
          <div className="space-y-1.5">
            {(bossData?.bindings ?? []).map((b) => (
              <div key={b.id} className="p-2.5 rounded-xl border text-xs flex justify-between items-center">
                <span><strong>{b.channel}</strong> · {b.externalSenderId} · <strong>{b.status}</strong></span>
                {b.status !== 'REVOKED' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/v1/workspaces/${workspace.id}/nextgen/boss/bindings/${b.id}/revoke`, {
                        method: 'POST',
                        workspaceId: workspace.id,
                      });
                      void qc.invalidateQueries({ queryKey: ['ng-boss', workspace.id] });
                      showToast('Boss binding revoked');
                    }}
                    className="px-2 py-1 rounded-lg border font-bold"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t text-xs">
            <div className="space-y-1.5">
              <div className="font-extrabold">🔁 Predictive Reorder Radar (Suggestions Only)</div>
              {(radarData?.opportunities ?? []).length === 0 ? (
                <div className="opacity-70">No repeat-order intervals due yet.</div>
              ) : (
                radarData!.opportunities.map((o) => (
                  <div key={o.customerId} className="p-2 rounded-xl border">
                    <div className="font-bold">{o.customerName} ({o.daysSinceLastOrder}d since last)</div>
                    <div className="text-[11px] opacity-80">{o.suggestionNote}</div>
                  </div>
                ))
              )}
            </div>
            <div className="space-y-1.5">
              <div className="font-extrabold">💰 Smart Wasooli Timing (Evidence-Based)</div>
              {(wasooliData?.candidates ?? []).slice(0, 5).map((c) => (
                <div key={c.customerId} className="p-2 rounded-xl border">
                  <div className="font-bold">{c.customerName} — {workspace.currency} {c.outstandingBalance}</div>
                  <div className="text-[11px] opacity-80">{c.recommendation}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Compact Contextual Strip embedded inside Unified Inbox for:
 * 1. Chat-to-Ledger Negotiation Sync (Commercial Proposal approval chips with version lock!)
 * 2. Cross-Language Voice Bridge (translate incoming/outgoing while preserving numbers/amounts!)
 */
export function InboxNextGenStrip({
  workspaceId,
  conversationId,
}: {
  workspaceId: string;
  conversationId: string;
}) {
  const qc = useQueryClient();
  const { showToast } = useUiStore();
  const [bridgeText, setBridgeText] = useState('');
  const [targetLang, setTargetLang] = useState('en');
  const [translatedOut, setTranslatedOut] = useState<string | null>(null);

  const { data: propData } = useQuery({
    queryKey: ['ng-proposals', workspaceId],
    queryFn: () =>
      apiFetch<{
        proposals: Array<{
          id: string;
          conversationId: string | null;
          proposalType: string;
          termStatus: string;
          amount: string | null;
          currency: string;
          summary: string;
          status: string;
          targetEntityVersion: number | null;
        }>;
      }>(`/api/v1/workspaces/${workspaceId}/nextgen/proposals`, { workspaceId }),
  });

  const convProps = (propData?.proposals ?? []).filter(
    (p) => p.conversationId === conversationId && p.status === 'PENDING_REVIEW',
  );

  return (
    <div className="px-3 py-2 border-t text-xs space-y-2" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={async () => {
              const res = await apiFetch<{ proposals: unknown[] }>(
                `/api/v1/workspaces/${workspaceId}/nextgen/proposals/extract`,
                { method: 'POST', workspaceId, body: { conversationId } },
              );
              void qc.invalidateQueries({ queryKey: ['ng-proposals', workspaceId] });
              showToast(res.proposals.length ? `Extracted ${res.proposals.length} commercial proposal(s) for approval` : 'No discount/return/promise proposal found in latest message');
            }}
            className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold"
          >
            🤝 Extract Chat-to-Ledger Proposal
          </button>
          {convProps.map((p) => (
            <span key={p.id} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-semibold">
              <span>{p.summary}</span>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/v1/workspaces/${workspaceId}/nextgen/proposals/${p.id}/apply`, {
                    method: 'POST',
                    workspaceId,
                    body: { expectedEntityVersion: p.targetEntityVersion ?? undefined },
                  });
                  void qc.invalidateQueries({ queryKey: ['ng-proposals', workspaceId] });
                  void qc.invalidateQueries({ queryKey: ['orders', workspaceId] });
                  showToast('Commercial proposal approved & applied!');
                }}
                className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold"
              >
                ✓ Apply
              </button>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/v1/workspaces/${workspaceId}/nextgen/proposals/${p.id}/reject`, {
                    method: 'POST',
                    workspaceId,
                  });
                  void qc.invalidateQueries({ queryKey: ['ng-proposals', workspaceId] });
                }}
                className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 font-bold"
              >
                ✕
              </button>
            </span>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <input
            value={bridgeText}
            onChange={(e) => setBridgeText(e.target.value)}
            placeholder="🌐 Voice Bridge translate..."
            className="px-2 py-1 text-[11px] tazko-input w-40"
          />
          <select value={targetLang} onChange={(e) => setTargetLang(e.target.value)} className="px-1.5 py-1 text-[11px] tazko-input">
            <option value="en">EN</option>
            <option value="ur-Latn">Roman UR</option>
            <option value="ar">AR</option>
            <option value="zh">ZH</option>
          </select>
          <button
            type="button"
            onClick={async () => {
              if (!bridgeText.trim()) return;
              const res = await apiFetch<{ record: { translatedText: string } }>(
                `/api/v1/workspaces/${workspaceId}/nextgen/voice-bridge/translate`,
                {
                  method: 'POST',
                  workspaceId,
                  body: { direction: 'OUTBOUND', conversationId, sourceLanguage: 'ur', targetLanguage: targetLang, originalText: bridgeText },
                },
              );
              setTranslatedOut(res.record.translatedText);
            }}
            className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
          >
            Translate
          </button>
        </div>
      </div>
      {translatedOut && (
        <div className="p-2 rounded-lg bg-white border border-emerald-200 text-[11px] flex justify-between items-center gap-2">
          <span>🌐 <strong>Voice Bridge Preview (Approval Required):</strong> {translatedOut}</span>
          <button type="button" onClick={() => setTranslatedOut(null)} className="font-bold">✕</button>
        </div>
      )}
    </div>
  );
}
