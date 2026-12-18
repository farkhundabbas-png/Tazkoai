'use client';

import { Inbox, Loader2, Paperclip, ShieldAlert, Star } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatRelativeTime } from './mail-utils';

export type MailListDensity = 'compact' | 'comfortable';

export interface VirtualThreadItem {
  id: string;
  subject: string;
  snippet: string | null;
  unreadCount: number;
  messageCount?: number;
  priority: string;
  priorityReason?: string | null;
  lastMessageAt: string;
  account?: {
    id: string;
    provider: string;
    displayName: string;
    emailAddress?: string | null;
  };
  latestMessage?: {
    fromEmail: string;
    fromName: string | null;
    attachmentCount?: number;
  } | null;
}

export const ROW_HEIGHT_BY_DENSITY: Record<MailListDensity, number> = {
  compact: 66,
  comfortable: 78,
};

/**
 * Wraps sanitized HTML email bodies in a strict, responsive document that constrains
 * wide marketing tables, giant images, code blocks, and unbroken URLs so external
 * email markup can NEVER overflow or break the parent Smart Inbox layout.
 */
export function buildConstrainedEmailHtmlDoc(sanitizedHtml: string): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<base target="_blank" />
<style>
  *, *::before, *::after { box-sizing: border-box !important; max-width: 100% !important; }
  html, body {
    margin: 0;
    padding: 14px 16px;
    width: 100%;
    max-width: 100% !important;
    overflow-x: hidden;
    overflow-wrap: anywhere;
    word-break: break-word;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 13.5px;
    line-height: 1.55;
    color: #0f172a;
    background: #ffffff;
  }
  img, svg, video, canvas, iframe {
    max-width: 100% !important;
    height: auto !important;
  }
  table {
    max-width: 100% !important;
    width: 100% !important;
    table-layout: fixed !important;
    border-collapse: collapse;
  }
  td, th {
    word-break: break-word !important;
    overflow-wrap: anywhere !important;
  }
  pre, code {
    white-space: pre-wrap !important;
    word-break: break-word !important;
    max-width: 100% !important;
  }
  a {
    color: #4f46e5;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  blockquote {
    margin: 8px 0;
    padding-left: 12px;
    border-left: 2px solid #cbd5e1;
    color: #475569;
  }
</style>
</head>
<body>${sanitizedHtml}</body>
</html>`;
}

/**
 * Hook for smooth desktop drag-resizable mail columns with viewport-safe clamping.
 */
export function useDesktopMailSplitters(defaults = { folder: 220, list: 360 }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [folderWidth, setFolderWidth] = useState(defaults.folder);
  const [listWidth, setListWidth] = useState(defaults.list);
  const [draggingHandle, setDraggingHandle] = useState<'folder' | 'list' | null>(null);

  const startResize = useCallback(
    (handle: 'folder' | 'list', startClientX: number) => {
      const startFolder = folderWidth;
      const startList = listWidth;
      const containerW = containerRef.current?.clientWidth ?? 1200;
      setDraggingHandle(handle);

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startClientX;
        if (handle === 'folder') {
          const maxFolder = Math.min(300, Math.max(180, containerW - startList - 320));
          setFolderWidth(Math.round(Math.max(176, Math.min(maxFolder, startFolder + dx))));
        } else {
          const maxList = Math.min(540, Math.max(260, containerW - startFolder - 300));
          setListWidth(Math.round(Math.max(260, Math.min(maxList, startList + dx))));
        }
      };

      const onUp = () => {
        setDraggingHandle(null);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [folderWidth, listWidth],
  );

  return {
    containerRef,
    folderWidth,
    listWidth,
    draggingHandle,
    startResize,
  };
}

export function VirtualizedThreadList({
  threads,
  totalCount,
  hasMore,
  loadingMore,
  isLoading,
  density,
  selectedThreadId,
  securityAlertThreadIds,
  showAccountTag = false,
  emptyMessage = 'No emails match this filter.',
  onSelectThread,
  onLoadMore,
  resetScrollKey,
}: {
  threads: VirtualThreadItem[];
  totalCount: number;
  hasMore: boolean;
  loadingMore: boolean;
  isLoading: boolean;
  density: MailListDensity;
  selectedThreadId: string | null;
  securityAlertThreadIds?: Set<string>;
  showAccountTag?: boolean;
  emptyMessage?: string;
  onSelectThread: (threadId: string) => void;
  onLoadMore: () => void;
  resetScrollKey: string;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const rowHeight = ROW_HEIGHT_BY_DENSITY[density];
  const footerHeight = hasMore ? 52 : 0;

  // Reset scroll top cleanly when folder / filter / search changes (preserving scroll on load-more)
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    setScrollTop(0);
  }, [resetScrollKey]);

  // Track exact container height via ResizeObserver (works across zoom levels & viewport resizes)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      setScrollTop(el.scrollTop);
      if (hasMore && !loadingMore && el.scrollHeight - el.scrollTop - el.clientHeight < 360) {
        onLoadMore();
      }
    },
    [hasMore, loadingMore, onLoadMore],
  );

  const overscan = 6;
  const { startIndex, endIndex, totalHeight } = useMemo(() => {
    const count = threads.length;
    const totalH = count * rowHeight + footerHeight;
    if (count === 0) return { startIndex: 0, endIndex: 0, totalHeight: 0 };
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(viewportHeight / rowHeight) + overscan * 2;
    const end = Math.min(count, start + visibleCount);
    return { startIndex: start, endIndex: end, totalHeight: totalH };
  }, [threads.length, rowHeight, footerHeight, scrollTop, viewportHeight]);

  const visibleSlice = useMemo(() => threads.slice(startIndex, endIndex), [threads, startIndex, endIndex]);

  if (isLoading && threads.length === 0) {
    return (
      <div
        ref={scrollRef}
        data-testid="inbox-list-scroll"
        className="flex-1 min-h-0 overflow-y-auto tazko-scroll p-6 text-center text-xs"
        style={{ color: 'var(--text-muted)' }}
      >
        <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2 text-indigo-600" />
        Loading conversations...
      </div>
    );
  }

  if (threads.length === 0) {
    return (
      <div
        ref={scrollRef}
        data-testid="inbox-list-scroll"
        className="flex-1 min-h-0 overflow-y-auto tazko-scroll p-8 text-center text-xs space-y-2"
        style={{ color: 'var(--text-muted)' }}
      >
        <Inbox className="w-6 h-6 mx-auto opacity-45" />
        <p>{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      data-testid="inbox-list-scroll"
      data-density={density}
      data-rendered-rows={visibleSlice.length}
      data-loaded-rows={threads.length}
      data-total-rows={totalCount}
      onScroll={handleScroll}
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden tazko-scroll relative"
    >
      <div style={{ height: `${totalHeight}px`, position: 'relative', width: '100%' }}>
        {visibleSlice.map((t, offsetIdx) => {
          const index = startIndex + offsetIdx;
          const isSelected = selectedThreadId === t.id;
          const isUnread = t.unreadCount > 0;
          const isImportant = t.priority === 'URGENT' || t.priority === 'IMPORTANT';
          const hasRisk = securityAlertThreadIds?.has(t.id) ?? false;
          const sender = t.latestMessage?.fromName || t.latestMessage?.fromEmail || t.account?.displayName || 'Sender';
          const isCompact = density === 'compact';

          return (
            <button
              key={t.id}
              type="button"
              data-testid={`inbox-thread-row-${t.id}`}
              data-selected={isSelected ? 'true' : 'false'}
              data-unread={isUnread ? 'true' : 'false'}
              onClick={() => onSelectThread(t.id)}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${rowHeight}px`,
                transform: `translateY(${index * rowHeight}px)`,
                borderBottom: '1px solid var(--border-subtle)',
                borderLeft: isSelected ? '3px solid var(--accent)' : '3px solid transparent',
                background: isSelected ? 'var(--bg-active)' : 'transparent',
              }}
              className={`text-left px-3 flex flex-col justify-center overflow-hidden transition-colors select-none ${
                isCompact ? 'gap-0.5 py-1.5' : 'gap-1 py-2'
              } ${isSelected ? '' : 'hover:bg-[var(--bg-hover)]'}`}
            >
              {/* Line 1: Sender + Metadata + Timestamp */}
              <div className="flex items-center justify-between gap-2 min-w-0 w-full leading-tight">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {isUnread && <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 shrink-0" />}
                  <span
                    className={`text-xs truncate ${isUnread ? 'font-bold' : 'font-medium'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {sender}
                  </span>
                  {(t.messageCount ?? 1) > 1 && (
                    <span className="text-[10px] font-medium shrink-0" style={{ color: 'var(--text-muted)' }}>
                      ({t.messageCount})
                    </span>
                  )}
                  {showAccountTag && t.account?.displayName && (
                    <span
                      className="hidden sm:inline-block text-[10px] px-1.5 py-0.5 rounded-md truncate max-w-[110px] shrink-0"
                      style={{ background: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                    >
                      {t.account.displayName}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[11px] shrink-0 tabular-nums ${isUnread ? 'font-semibold' : ''}`}
                  style={{ color: isUnread ? 'var(--accent)' : 'var(--text-muted)' }}
                >
                  {formatRelativeTime(t.lastMessageAt)}
                </span>
              </div>

              {/* Line 2: Subject + Icons */}
              <div className="flex items-center justify-between gap-2 min-w-0 w-full leading-tight">
                <span
                  className={`text-xs truncate flex-1 ${isUnread ? 'font-semibold' : 'font-normal'}`}
                  style={{ color: isUnread ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                >
                  {t.subject || '(No Subject)'}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {hasRisk && <ShieldAlert className="w-3.5 h-3.5 text-rose-600" aria-label="Security alert" />}
                  {isImportant && (
                    <Star
                      className="w-3 h-3 text-amber-500 fill-amber-400"
                      aria-label={t.priority === 'URGENT' ? 'Urgent' : 'Important'}
                    />
                  )}
                  {(t.latestMessage?.attachmentCount ?? 0) > 0 && (
                    <Paperclip className="w-3 h-3" style={{ color: 'var(--text-muted)' }} aria-label="Has attachment" />
                  )}
                </div>
              </div>

              {/* Line 3: Single-line Truncated Preview */}
              <div
                className="text-[11px] truncate w-full leading-tight"
                style={{ color: 'var(--text-muted)' }}
              >
                {t.snippet || '\u00A0'}
              </div>
            </button>
          );
        })}

        {hasMore && (
          <div
            style={{
              position: 'absolute',
              top: `${threads.length * rowHeight}px`,
              left: 0,
              width: '100%',
              height: `${footerHeight}px`,
            }}
            className="flex items-center justify-center px-3"
          >
            <button
              type="button"
              data-testid="inbox-load-more-btn"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="px-3.5 py-1.5 rounded-lg border text-xs font-semibold hover:border-indigo-400 disabled:opacity-50 inline-flex items-center gap-1.5"
              style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              {loadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>
                {loadingMore
                  ? 'Loading more...'
                  : `Load more (${threads.length.toLocaleString()} of ${totalCount.toLocaleString()})`}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
