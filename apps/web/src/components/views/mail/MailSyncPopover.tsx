'use client';

import { ChevronDown, History, Loader2, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatFriendlyMailError, formatRelativeTime } from './mail-utils';

export interface SyncPopoverAccount {
  id: string;
  displayName: string;
  emailAddress?: string | null;
  syncStatus?: string;
  syncRange?: string;
  backfillStatus?: string;
  backfillSyncedCount?: number;
  backfillTotalEst?: number | null;
  messageCount?: number;
  lastSyncedAt?: string | null;
  lastError?: string | null;
}

export function MailSyncPopover({
  account,
  selectedRange,
  onChangeRange,
  onIncrementalSync,
  onBackfillSync,
  onCancelSync,
}: {
  account: SyncPopoverAccount;
  selectedRange: string;
  onChangeRange: (range: string) => void;
  onIncrementalSync: () => void;
  onBackfillSync: (range: string) => void;
  onCancelSync: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const isSyncing =
    account.syncStatus === 'SYNCING' ||
    account.backfillStatus === 'SYNCING' ||
    account.backfillStatus === 'QUEUED';
  const hasError = Boolean(account.lastError && account.syncStatus === 'ERROR');

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const statusLabel = isSyncing
    ? `Syncing ${account.backfillSyncedCount ?? 0}${account.backfillTotalEst ? `/${account.backfillTotalEst}` : ''}…`
    : hasError
      ? 'Sync error'
      : account.lastSyncedAt
        ? `Synced ${formatRelativeTime(account.lastSyncedAt)}`
        : 'Not synced';

  return (
    <div ref={rootRef} className="relative flex items-center gap-1 shrink-0">
      {/* Compact Toolbar Trigger: Last Synced Status + Popover Chevron */}
      <button
        type="button"
        data-testid="inbox-sync-popover-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        title="Mailbox sync settings, historical range & backfill"
        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
          hasError
            ? 'border-rose-300 bg-rose-50 text-rose-700'
            : isSyncing
              ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
              : 'hover:border-indigo-400'
        }`}
        style={
          hasError || isSyncing
            ? undefined
            : { background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }
        }
      >
        {isSyncing && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
        <span className="max-w-[120px] truncate">{statusLabel}</span>
        <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
      </button>

      {/* Direct One-Click Refresh Icon */}
      <button
        type="button"
        data-testid="inbox-refresh-btn"
        onClick={onIncrementalSync}
        disabled={account.syncStatus === 'SYNCING'}
        title="Check for new emails"
        aria-label="Refresh mailbox"
        className="p-1.5 rounded-lg border hover:border-indigo-400 disabled:opacity-50 shrink-0"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
      >
        <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-indigo-600' : ''}`} />
      </button>

      {/* Compact Synchronization Popover (Zero vertical footprint when closed) */}
      {open && (
        <div
          role="dialog"
          aria-label="Mailbox synchronization controls"
          data-testid="inbox-sync-popover"
          className="absolute right-0 top-full mt-1.5 z-40 w-72 max-w-[calc(100vw-24px)] rounded-2xl border p-3.5 shadow-xl space-y-3 text-xs"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <History className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span className="font-bold truncate">Mailbox Sync</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close sync popover"
              className="p-1 rounded-lg hover:bg-black/5"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="text-[11px] space-y-0.5" style={{ color: 'var(--text-muted)' }}>
            <div className="truncate font-semibold" style={{ color: 'var(--text-primary)' }}>
              {account.displayName}
            </div>
            <div>
              {account.lastSyncedAt ? `Last synced ${formatRelativeTime(account.lastSyncedAt)}` : 'Not synced yet'}
              {typeof account.messageCount === 'number' ? ` · ${account.messageCount.toLocaleString()} synced` : ''}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Historical sync range
            </label>
            <div className="flex items-center gap-2">
              <select
                data-testid="inbox-sync-range-select"
                aria-label="Historical sync range"
                value={selectedRange}
                onChange={(e) => onChangeRange(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold tazko-input"
              >
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="90d">Last 90 days</option>
                <option value="1y">Last 1 year</option>
                <option value="all">All emails</option>
              </select>
              <button
                type="button"
                data-testid="inbox-backfill-btn"
                disabled={isSyncing}
                onClick={() => onBackfillSync(selectedRange)}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50 shrink-0"
              >
                Backfill
              </button>
            </div>
          </div>

          {isSyncing && (
            <div
              className="p-2.5 rounded-xl border space-y-2 text-[11px]"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-700 truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">
                    Synced {(account.backfillSyncedCount ?? 0).toLocaleString()}
                    {account.backfillTotalEst ? ` of ~${account.backfillTotalEst.toLocaleString()}` : ''} emails
                  </span>
                </span>
                <button
                  type="button"
                  data-testid="inbox-cancel-sync-btn"
                  onClick={onCancelSync}
                  className="px-2 py-0.5 rounded-md border border-rose-200 text-rose-700 font-semibold hover:bg-rose-50 shrink-0"
                >
                  Cancel
                </button>
              </div>
              {account.backfillTotalEst && account.backfillTotalEst > 0 ? (
                <div className="h-1.5 rounded-full overflow-hidden bg-indigo-100">
                  <div
                    className="h-full bg-indigo-600 transition-all"
                    style={{
                      width: `${Math.min(100, Math.round(((account.backfillSyncedCount ?? 0) / account.backfillTotalEst) * 100))}%`,
                    }}
                  />
                </div>
              ) : null}
            </div>
          )}

          {hasError && (
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">
              <span className="truncate">{formatFriendlyMailError(account.lastError)}</span>
              <button
                type="button"
                data-testid="inbox-retry-sync-btn"
                onClick={() => onBackfillSync(selectedRange)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-600 text-white font-bold shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
