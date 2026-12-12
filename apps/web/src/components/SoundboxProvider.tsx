'use client';

import { API_URL, apiFetch } from '@/lib/api';
import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

export interface SoundboxConfigState {
  enabled: boolean;
  volume: number;
  silentMode: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  language: 'ur-Latn' | 'ur' | 'en';
  hideRevenuePublic: boolean;
  hideCustomerNamePublic: boolean;
  hideAmountPublic: boolean;
}

export interface SoundboxLiveEvent {
  id: string;
  eventType:
    | 'PAYMENT_VERIFIED'
    | 'CASH_SETTLED'
    | 'CASH_SHORTAGE'
    | 'RECEIPT_SUSPICIOUS'
    | 'CUSTOMER_CONFIRMED'
    | 'NEW_CUSTOMER_ORDER';
  severity: 'SUCCESS' | 'WARN' | 'ALERT' | 'INFO';
  title: string;
  spokenText: string;
  spokenTextPublic?: string;
  spokenTextPrivate?: string;
  dedupeKey: string;
  createdAt: string;
}

const DEFAULT_CFG: SoundboxConfigState = {
  enabled: true,
  volume: 0.85,
  silentMode: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  language: 'ur-Latn',
  hideRevenuePublic: true,
  hideCustomerNamePublic: true,
  hideAmountPublic: true,
};

function isQuietHoursNow(startHHMM: string, endHHMM: string): boolean {
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(eh)) return false;
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = (sh ?? 22) * 60 + (sm ?? 0);
  const e = (eh ?? 7) * 60 + (em ?? 0);
  return s <= e ? cur >= s && cur < e : cur >= s || cur < e;
}

/** Synthesize crisp Web Audio API chimes (zero external audio file dependency, safe browser fallback). */
export function playSoundboxChime(eventType: SoundboxLiveEvent['eventType'], volume: number) {
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const notes =
      eventType === 'RECEIPT_SUSPICIOUS' || eventType === 'CASH_SHORTAGE'
        ? [520, 390, 320]
        : eventType === 'PAYMENT_VERIFIED' || eventType === 'CASH_SETTLED'
          ? [523.25, 659.25, 783.99]
          : [587.33, 880];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = eventType === 'RECEIPT_SUSPICIOUS' ? 'sawtooth' : 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(Math.max(0.01, Math.min(0.4, volume * 0.25)), ctx.currentTime + i * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.25);
    });
    setTimeout(() => void ctx.close().catch(() => {}), 1000);
  } catch {
    // Browser autoplay policy may block until first user gesture
  }
}

export function SoundboxWidget({ workspaceId }: { workspaceId: string }) {
  const [config, setConfig] = useState<SoundboxConfigState>(DEFAULT_CFG);
  const [connected, setConnected] = useState(false);
  const [open, setOpen] = useState(false);
  const [lastEvent, setLastEvent] = useState<SoundboxLiveEvent | null>(null);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const configRef = useRef(config);
  configRef.current = config;

  function claimEventAcrossTabs(dedupeKey: string): boolean {
    if (seenKeysRef.current.has(dedupeKey)) return false;
    seenKeysRef.current.add(dedupeKey);
    if (typeof window !== 'undefined') {
      try {
        const ringRaw = window.localStorage.getItem('tazko_sb_seen_ring');
        const ring: string[] = ringRaw ? (JSON.parse(ringRaw) as string[]) : [];
        if (ring.includes(dedupeKey)) return false;
        const nextRing = [...ring.slice(-99), dedupeKey];
        window.localStorage.setItem('tazko_sb_seen_ring', JSON.stringify(nextRing));
      } catch {
        // Ignore storage quota errors gracefully
      }
    }
    return true;
  }

  function announceEvent(ev: SoundboxLiveEvent) {
    setLastEvent(ev);
    const cfg = configRef.current;
    if (!cfg.enabled || cfg.silentMode) return;
    if (isQuietHoursNow(cfg.quietHoursStart, cfg.quietHoursEnd)) return;
    if (!claimEventAcrossTabs(ev.dedupeKey)) return;

    playSoundboxChime(ev.eventType, cfg.volume);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const usePublic = cfg.hideRevenuePublic || cfg.hideCustomerNamePublic || cfg.hideAmountPublic;
        const text = usePublic ? (ev.spokenTextPublic || ev.spokenText) : (ev.spokenTextPrivate || ev.spokenText);
        const utter = new SpeechSynthesisUtterance(text);
        utter.volume = Math.max(0, Math.min(1, cfg.volume));
        utter.lang = cfg.language === 'en' ? 'en-US' : 'ur-PK';
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore browser TTS error gracefully
      }
    }
  }

  useEffect(() => {
    let active = true;
    apiFetch<{ config: SoundboxConfigState; events: SoundboxLiveEvent[] }>(
      `/api/v1/workspaces/${workspaceId}/finance/soundbox`,
      { workspaceId },
    )
      .then((res) => {
        if (!active) return;
        if (res.config) setConfig({ ...DEFAULT_CFG, ...res.config });
        if (res.events?.[0]) {
          seenKeysRef.current.add(res.events[0].dedupeKey);
          setLastEvent(res.events[0]);
        }
      })
      .catch(() => {});

    const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('tazko-soundbox') : null;
    if (bc) {
      bc.onmessage = (m) => {
        if (m.data?.dedupeKey) seenKeysRef.current.add(String(m.data.dedupeKey));
      };
    }

    const token = typeof window !== 'undefined' ? window.localStorage.getItem('tazko_token') : null;
    let socket: Socket | null = null;
    if (token) {
      socket = io(API_URL, {
        path: '/ws',
        auth: { token, workspaceId },
        reconnection: true,
        reconnectionDelay: 2500,
      });
      socket.on('connect', () => setConnected(true));
      socket.on('disconnect', () => setConnected(false));
      socket.on('soundbox:event', (ev: SoundboxLiveEvent) => {
        bc?.postMessage({ dedupeKey: ev.dedupeKey });
        announceEvent(ev);
      });
    }

    return () => {
      active = false;
      socket?.disconnect();
      bc?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  async function savePatch(patch: Partial<SoundboxConfigState>) {
    const next = { ...config, ...patch };
    setConfig(next);
    await apiFetch(`/api/v1/workspaces/${workspaceId}/finance/soundbox/config`, {
      method: 'PATCH',
      workspaceId,
      body: patch,
    }).catch(() => {});
  }

  return (
    <div className="relative">
      <button
        type="button"
        data-testid="soundbox-toggle-btn"
        onClick={() => setOpen((v) => !v)}
        className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 whitespace-nowrap ${
          config.silentMode
            ? 'bg-slate-100 text-slate-600 border-slate-300'
            : connected
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-amber-50 text-amber-800 border-amber-200'
        }`}
        title="TAZKO AI Soundbox (Counter Privacy & Audio Controls)"
      >
        <span>{config.silentMode ? '🔇' : '🔊'}</span>
        <span className="hidden sm:inline">Soundbox</span>
      </button>

      {open && (
        <div
          data-testid="soundbox-popover"
          className="fixed sm:absolute right-3 sm:right-0 top-14 sm:top-11 w-[calc(100vw-24px)] sm:w-80 rounded-2xl border shadow-2xl p-4 z-50 space-y-3 text-xs"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
        >
          <div className="flex items-center justify-between">
            <div className="font-extrabold">🔊 TAZKO AI Soundbox</div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
              {connected ? 'Live' : 'Standby'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="font-semibold">Soundbox Enabled</label>
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => void savePatch({ enabled: e.target.checked })}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="font-semibold">Silent Mode</label>
            <input
              type="checkbox"
              checked={config.silentMode}
              onChange={(e) => void savePatch({ silentMode: e.target.checked })}
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between">
              <span className="font-semibold">Volume</span>
              <span>{Math.round(config.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={config.volume}
              onChange={(e) => void savePatch({ volume: Number(e.target.value) })}
              className="w-full"
            />
          </div>

          <div className="p-2.5 rounded-xl border space-y-1.5" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
            <div className="font-bold text-[11px]">🛡️ Public Counter Privacy (On by Default)</div>
            <label className="flex items-center justify-between gap-2">
              <span>Hide total revenue aloud</span>
              <input
                type="checkbox"
                checked={config.hideRevenuePublic}
                onChange={(e) => void savePatch({ hideRevenuePublic: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Hide customer names aloud</span>
              <input
                type="checkbox"
                checked={config.hideCustomerNamePublic}
                onChange={(e) => void savePatch({ hideCustomerNamePublic: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Hide payment amounts aloud</span>
              <input
                type="checkbox"
                checked={config.hideAmountPublic}
                onChange={(e) => void savePatch({ hideAmountPublic: e.target.checked })}
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Language</span>
              <select
                value={config.language}
                onChange={(e) => void savePatch({ language: e.target.value as SoundboxConfigState['language'] })}
                className="px-2 py-1 rounded-lg border text-xs tazko-input"
              >
                <option value="ur-Latn">Roman Urdu</option>
                <option value="ur">Urdu</option>
                <option value="en">English</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Quiet Hours</span>
              <div className="flex items-center gap-1">
                <input
                  type="time"
                  value={config.quietHoursStart}
                  onChange={(e) => void savePatch({ quietHoursStart: e.target.value })}
                  className="px-1.5 py-0.5 rounded border text-[11px] tazko-input"
                />
                <span>–</span>
                <input
                  type="time"
                  value={config.quietHoursEnd}
                  onChange={(e) => void savePatch({ quietHoursEnd: e.target.value })}
                  className="px-1.5 py-0.5 rounded border text-[11px] tazko-input"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => playSoundboxChime('PAYMENT_VERIFIED', config.volume)}
              className="w-full py-1.5 rounded-lg bg-indigo-600 text-white font-bold"
            >
              ▶ Test Chime
            </button>
          </div>

          {lastEvent && (
            <div className="p-2 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 text-[11px]">
              <div className="font-bold">Last Event: {lastEvent.title}</div>
              <div className="opacity-80 mt-0.5">{lastEvent.spokenTextPublic || lastEvent.spokenText}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
