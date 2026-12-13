'use client';

import { apiFetch } from '@/lib/api';
import { getDukanCopy } from '@/lib/dukanCopy';
import { useUiStore, type NavView, type NextGenSection, type WorkspaceSummary } from '@/lib/store';
import { useQuery } from '@tanstack/react-query';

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

interface CashPreview {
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
}

interface DukanBriefingItem {
  conversationId: string;
  customerName: string;
  channel: string;
  statusBadge: string;
  messageDirection: 'INBOUND' | 'OUTBOUND' | 'SANDBOX_OUTBOUND';
  replyStatus: string;
  isFromToday: boolean;
  summary: string;
  khataBalance: string;
  unreadCount: number;
  lastMessageAt: string;
}

interface SetupChecklistResponse {
  completedCount: number;
  totalCount: number;
  isComplete?: boolean;
  liveExternalChannelsCount?: number;
  sandboxChannelsCount?: number;
}

export function DukanDashboard({
  workspace,
  onOpenVoice,
  onNavigate,
}: {
  workspace: WorkspaceSummary;
  onOpenVoice: () => void;
  onNavigate: (view: NavView, section?: NextGenSection) => void;
}) {
  const { language, setSelectedConversationId } = useUiStore();
  const copy = getDukanCopy(language);
  const cur = workspace.currency || 'PKR';

  const { data: pulse, isLoading: pulseLoading, error: pulseError } = useQuery({
    queryKey: ['nextgen-pulse', workspace.id],
    queryFn: () => apiFetch<PulseSnapshot>(`/api/v1/workspaces/${workspace.id}/nextgen/pulse`, { workspaceId: workspace.id }),
    staleTime: 15_000,
  });

  const { data: cashPreview } = useQuery({
    queryKey: ['dukan-cash-preview', workspace.id],
    queryFn: () =>
      apiFetch<CashPreview>(`/api/v1/workspaces/${workspace.id}/finance/cash-settlement/preview`, {
        workspaceId: workspace.id,
      }),
    staleTime: 20_000,
  });

  const { data: briefingData } = useQuery({
    queryKey: ['dukan-chats-preview', workspace.id],
    queryFn: () =>
      apiFetch<{ items: DukanBriefingItem[] }>(
        `/api/v1/workspaces/${workspace.id}/ai/briefing?lang=${encodeURIComponent(language)}`,
        { workspaceId: workspace.id },
      ),
    staleTime: 20_000,
  });

  const { data: checklist } = useQuery({
    queryKey: ['setup-checklist', workspace.id],
    queryFn: () =>
      apiFetch<SetupChecklistResponse>(`/api/v1/workspaces/${workspace.id}/setup-checklist`, {
        workspaceId: workspace.id,
      }),
    staleTime: 60_000,
  });

  function readSummaryAloud() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !pulse) return;
    const text =
      language === 'en'
        ? `Today's sales are ${cur} ${pulse.salesToday}, cash received ${cur} ${pulse.cashReceiptsToday}, verified bank receipts ${cur} ${pulse.verifiedPaymentsToday}, customer credit ${cur} ${pulse.pendingCustomerUdhaar}, and ${pulse.pendingOrdersCount} pending orders.`
        : `Aaj ki sale ${cur} ${pulse.salesToday} hai, cash ${cur} ${pulse.cashReceiptsToday} mila, verified digital ${cur} ${pulse.verifiedPaymentsToday} mila, gahakon se ${cur} ${pulse.pendingCustomerUdhaar} lena hai, aur ${pulse.pendingOrdersCount} orders pending hain.`;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = language === 'en' ? 'en-US' : 'ur-PK';
    window.speechSynthesis.speak(u);
  }

  // Strictly prioritize at most TWO proactive action cards based on actual urgency!
  const actionCandidates: Array<{
    id: string;
    severity: 'RED' | 'AMBER' | 'GREEN';
    title: string;
    detail: string;
    cta: string;
    view: NavView;
    section?: NextGenSection;
  }> = [];

  if (pulse) {
    if (pulse.suspiciousReceiptsCount > 0 || pulse.unverifiedPaymentClaimsCount > 0) {
      actionCandidates.push({
        id: 'suspicious-pay',
        severity: pulse.suspiciousReceiptsCount > 0 ? 'RED' : 'AMBER',
        title:
          pulse.suspiciousReceiptsCount > 0
            ? `🚨 ${pulse.suspiciousReceiptsCount} Suspicious Receipt Check Karein`
            : `🛡️ ${pulse.unverifiedPaymentClaimsCount} Unverified Payment Proof`,
        detail: 'Bank app ya alert email se tasdeeq ke baad hi order paid mark karein.',
        cta: 'Proof Check',
        view: 'dukan_hub',
        section: 'payments',
      });
    }
    if (pulse.pendingOrdersCount > 0) {
      actionCandidates.push({
        id: 'pending-orders',
        severity: 'AMBER',
        title: `🧾 ${pulse.pendingOrdersCount} Pending Order(s) Tayar / Dispatch Karein`,
        detail: 'Bills & Rider screen se bill confirm karein ya rider bhejein.',
        cta: 'Bills Kholein',
        view: 'orders',
      });
    }
    if (pulse.lowStockCount > 0 || pulse.marginAlertsCount > 0) {
      actionCandidates.push({
        id: 'stock-margin',
        severity: 'AMBER',
        title: `📦 ${pulse.lowStockCount} Low Stock · ${pulse.marginAlertsCount} Rate Alert`,
        detail: 'Samaan khatam hone ya rate kam hone se pehle check karein.',
        cta: 'Stock Dekhein',
        view: 'dukan_hub',
        section: 'inventory',
      });
    }
    if (pulse.unreadConversationsCount > 0) {
      actionCandidates.push({
        id: 'unread-chats',
        severity: 'AMBER',
        title: `💬 ${pulse.unreadConversationsCount} Naye Gahak Messages`,
        detail: 'Gahakon ke sawaal ya order messages ka jawab dein.',
        cta: 'Messages',
        view: 'inbox',
      });
    }
    if (Number(pulse.pendingCustomerUdhaar) > 0) {
      actionCandidates.push({
        id: 'udhaar-wasooli',
        severity: 'GREEN',
        title: `📒 Gahakon Se ${cur} ${pulse.pendingCustomerUdhaar} Lena Hai`,
        detail: 'Khata ya polite wasooli reminder bhej kar raqam wasool karein.',
        cta: 'Khata Kholein',
        view: 'khata',
      });
    }
  }
  const proactiveCards = actionCandidates.slice(0, 2);

  const supplierPayableSummary = pulse
    ? Object.entries(pulse.supplierPayablesByCurrency)
        .map(([c, v]) => `${c} ${v}`)
        .join(' · ') || `${cur} 0.00`
    : `${cur} 0.00`;

  const todayFormatted = new Date().toLocaleDateString(language === 'en' ? 'en-US' : 'en-PK', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });

  const recentChats = (briefingData?.items ?? []).slice(0, 3);
  const setupIncomplete = Boolean(checklist && !checklist.isComplete && checklist.completedCount < checklist.totalCount);

  return (
    <div data-testid="dukan-dashboard" className="space-y-5">
      {/* A. Shopkeeper-First Greeting & Single Prominent Voice CTA */}
      <section className="tazko-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-600">
            🏪 {workspace.name} · {todayFormatted}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-0.5" style={{ fontFamily: 'var(--font-display)' }}>
            Assalam-o-Alaikum — Aaj Ka Hisab
          </h1>
          <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Sale, cash, bank wasooli, gahak udhaar aur aaj ke zaroori kaam ek nazar mein.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={readSummaryAloud}
            className="px-3.5 py-2.5 rounded-xl border text-xs font-bold transition hover:border-emerald-500"
            style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            🔊 {copy.readAloud}
          </button>
          <button
            type="button"
            data-testid="dukan-hero-voice-btn"
            onClick={onOpenVoice}
            className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-extrabold shadow-sm hover:bg-emerald-700 transition flex items-center gap-2"
          >
            <span aria-hidden="true">🎙️</span>
            <span>{copy.voiceCta}</span>
          </button>
        </div>
      </section>

      {/* Incomplete Setup Compact Bar ONLY (Completely hidden once 10/10 complete!) */}
      {setupIncomplete && checklist && (
        <div
          data-testid="compact-setup-indicator"
          className="tazko-card px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-center gap-2.5">
            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold">
              Setup {checklist.completedCount}/{checklist.totalCount}
            </span>
            <span style={{ color: 'var(--text-secondary)' }}>
              {checklist.liveExternalChannelsCount ? 'Live channel connected.' : 'Sandbox ready — connect live WhatsApp/Telegram anytime in Settings.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('dukan_hub', 'payments')}
            className="font-bold text-emerald-700 hover:underline"
          >
            Continue Setup →
          </button>
        </div>
      )}

      {pulseError && (
        <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50 text-rose-900 text-xs font-semibold">
          ⚠️ Aaj ka hisab load nahi ho saka. Dobara refresh karein.
        </div>
      )}

      {/* B. Today Financial Overview — Answers All Shopkeeper Questions Immediately (Zero Duplication) */}
      <section data-testid="dukan-financial-overview" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <div className="tazko-card p-4 border-t-4 border-t-emerald-500">
          <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
            🧾 Aaj Ki Sale
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-1">
            {pulseLoading ? '...' : `${cur} ${pulse?.salesToday ?? '0.00'}`}
          </div>
          <div className="text-[11px] mt-1 font-semibold text-emerald-700">
            {pulse?.pendingOrdersCount ?? 0} pending orders
          </div>
        </div>

        <div className="tazko-card p-4 border-t-4 border-t-teal-500">
          <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
            💵 Cash Mila (Aaj)
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-1">
            {pulseLoading ? '...' : `${cur} ${pulse?.cashReceiptsToday ?? '0.00'}`}
          </div>
          <div className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            Drawer + counter cash
          </div>
        </div>

        <div className="tazko-card p-4 border-t-4 border-t-indigo-500">
          <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
            🏦 Bank / Digital Mila
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-1">
            {pulseLoading ? '...' : `${cur} ${pulse?.verifiedPaymentsToday ?? '0.00'}`}
          </div>
          <div className="text-[11px] mt-1 font-semibold text-amber-700">
            {pulse && pulse.unverifiedPaymentClaimsCount > 0
              ? `${pulse.unverifiedPaymentClaimsCount} unverified claim(s)`
              : 'Verified receipts only'}
          </div>
        </div>

        <div className="tazko-card p-4 border-t-4 border-t-rose-500">
          <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
            📒 Gahakon Se Lena Hai
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-1 text-rose-600">
            {pulseLoading ? '...' : `${cur} ${pulse?.pendingCustomerUdhaar ?? '0.00'}`}
          </div>
          <div className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            Total Udhaar Khata
          </div>
        </div>

        <div className="tazko-card p-4 border-t-4 border-t-amber-500 col-span-2 md:col-span-1">
          <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
            🏭 Supplier Ko Dena Hai
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-1">
            {pulseLoading ? '...' : supplierPayableSummary}
          </div>
          <div className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            {pulse?.lowStockCount ?? 0} low stock items
          </div>
        </div>
      </section>

      {/* C. Quick Actions Row — Shopkeeper Everyday Workflows */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {[
          { icon: '🧾', title: 'Naya Bill', desc: 'Order ya parchi banayein', action: () => onNavigate('orders') },
          { icon: '📒', title: 'Udhaar Entry', desc: 'Khata likhein ya wasooli', action: () => onNavigate('khata') },
          { icon: '🛡️', title: 'Paise Mile', desc: 'Payment proof check karein', action: () => onNavigate('dukan_hub', 'payments') },
          { icon: '🛵', title: 'Delivery / Rider', desc: 'Rider bhejein & proof dekhein', action: () => onNavigate('orders') },
          { icon: '📸', title: 'Stock & Suppliers', desc: 'Rate, stock & kharidari', action: () => onNavigate('dukan_hub', 'inventory') },
        ].map((qa) => (
          <button
            key={qa.title}
            type="button"
            onClick={qa.action}
            className="tazko-card p-3.5 text-left hover:border-emerald-500 transition flex items-center gap-3"
          >
            <span className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center text-lg shrink-0">
              {qa.icon}
            </span>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold truncate">{qa.title}</div>
              <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                {qa.desc}
              </div>
            </div>
          </button>
        ))}
      </section>

      {/* D & E. Balanced 12-Column Desktop Grid: Urgent Actions + Customer Chats (Left) | Shaam Ka Hisab (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-5">
          {/* Strictly MAX 2 Proactive Action Cards */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-extrabold">⚡ Aaj Ke Zaroori Kaam</h2>
            {proactiveCards.length === 0 ? (
              <div className="tazko-card p-4 text-xs" style={{ color: 'var(--text-muted)' }}>
                ✓ Abhi koi urgent kaam pending nahi hai. Sab theek chal raha hai!
              </div>
            ) : (
              <div data-testid="proactive-action-cards" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {proactiveCards.map((c) => (
                  <div
                    key={c.id}
                    data-testid="proactive-action-card"
                    className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 ${
                      c.severity === 'RED'
                        ? 'bg-rose-50 border-rose-300 text-rose-950'
                        : c.severity === 'AMBER'
                          ? 'bg-amber-50 border-amber-300 text-amber-950'
                          : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    }`}
                  >
                    <div>
                      <div className="font-extrabold text-sm">{c.title}</div>
                      <div className="text-xs opacity-85 mt-1">{c.detail}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate(c.view, c.section)}
                      className="self-start px-3.5 py-1.5 rounded-xl bg-white text-slate-900 border border-slate-200 text-xs font-extrabold shadow-xs hover:bg-slate-50"
                    >
                      {c.cta} →
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Clean, Direction-Accurate Customer Messages Snapshot */}
          <section className="tazko-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold">💬 Gahakon Ke Taaza Messages</h2>
              <button
                type="button"
                onClick={() => onNavigate('inbox')}
                className="text-xs font-bold text-emerald-700 hover:underline"
              >
                Saare Messages →
              </button>
            </div>
            {recentChats.length === 0 ? (
              <div className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                Abhi koi gahak message nahi aaya.
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {recentChats.map((chat) => (
                  <div key={chat.conversationId} className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold truncate">{chat.customerName}</span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            chat.messageDirection === 'INBOUND'
                              ? 'bg-emerald-100 text-emerald-900'
                              : chat.messageDirection === 'SANDBOX_OUTBOUND'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-slate-200 text-slate-800'
                          }`}
                        >
                          {chat.messageDirection === 'INBOUND'
                            ? '↓ Gahak Message'
                            : chat.messageDirection === 'SANDBOX_OUTBOUND'
                              ? '🧪 Test Reply'
                              : '↑ Aapka Jawab'}
                        </span>
                        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {chat.isFromToday ? 'Aaj' : new Date(chat.lastMessageAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-xs mt-1 truncate" style={{ color: 'var(--text-secondary)' }}>
                        {chat.summary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedConversationId(chat.conversationId);
                        onNavigate('inbox');
                      }}
                      className="px-3 py-1.5 rounded-xl border text-xs font-bold shrink-0 hover:border-emerald-500"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      Kholein →
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Integrated Shaam Ka Hisab Card */}
        <aside className="lg:col-span-5 tazko-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold">🌙 {copy.shaamKaHisab}</h2>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Aaj ka galla (cash drawer) aur rider cash alag-alag hisab
              </p>
            </div>
            {pulse?.latestCashSettlement && (
              <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900">
                Last: {pulse.latestCashSettlement.varianceStatus}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-xl border" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Opening Cash</div>
              <div className="font-extrabold text-sm mt-0.5">{cur} {cashPreview?.openingCash ?? '0.00'}</div>
            </div>
            <div className="p-3 rounded-xl border" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Counter + Wasooli</div>
              <div className="font-extrabold text-sm mt-0.5">
                {cur} {cashPreview ? (Number(cashPreview.counterCashSales) + Number(cashPreview.cashCollections)).toFixed(2) : '0.00'}
              </div>
            </div>
            <div className="p-3 rounded-xl border" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Rider Handover</div>
              <div className="font-extrabold text-sm mt-0.5">{cur} {cashPreview?.riderCashHandedOver ?? '0.00'}</div>
              {cashPreview && Number(cashPreview.riderCashPendingHandover) > 0 && (
                <div className="text-[10px] text-amber-700 font-semibold">Pending: {cur} {cashPreview.riderCashPendingHandover}</div>
              )}
            </div>
            <div className="p-3 rounded-xl border bg-emerald-50 border-emerald-200 text-emerald-950">
              <div className="text-[11px] font-bold">Expected Galla</div>
              <div className="font-extrabold text-base mt-0.5">{cur} {cashPreview?.expectedCashInDrawer ?? '0.00'}</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('dukan_hub', 'cash')}
            className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-extrabold hover:bg-emerald-700 transition"
          >
            ✓ Shaam Ka Hisab Close Karein →
          </button>
        </aside>
      </div>
    </div>
  );
}
