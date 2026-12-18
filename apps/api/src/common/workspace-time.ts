/**
 * Shared authoritative workspace-timezone date boundary utilities.
 * Used identically across FinanceService, BusinessAnalyticsService, Dashboards,
 * NextGenService, and Voice Assistant tools to guarantee 100% Dashboard-to-Voice parity.
 */

export interface WorkspaceDayBounds {
  dateKey: string;
  startUtc: Date;
  endUtc: Date;
}

export type WorkspaceDateRangeKind = 'today' | 'yesterday' | '7d' | '30d' | 'custom' | 'date';

export interface WorkspaceDateRangeBounds {
  range: WorkspaceDateRangeKind;
  label: string;
  timezone: string;
  fromDateKey: string;
  toDateKey: string;
  startUtc: Date;
  endUtc: Date;
}

export function getWorkspaceTodayDateKey(timezone: string, now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value ?? String(now.getUTCFullYear());
    const m = parts.find((p) => p.type === 'month')?.value ?? String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = parts.find((p) => p.type === 'day')?.value ?? String(now.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getWorkspaceDayBounds(timezone: string, explicitDateYYYYMMDD?: string): WorkspaceDayBounds {
  const tz = timezone || 'Asia/Karachi';
  try {
    const dateKey =
      explicitDateYYYYMMDD && /^\d{4}-\d{2}-\d{2}$/.test(explicitDateYYYYMMDD.trim())
        ? explicitDateYYYYMMDD.trim()
        : getWorkspaceTodayDateKey(tz);
    const [y, m, d] = dateKey.split('-').map(Number);
    const utcMidnight = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1, 0, 0, 0));
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(utcMidnight);
    const num = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
    const zh = num('hour') === 24 ? 0 : num('hour');
    const zonedAsUtcMs = Date.UTC(num('year'), num('month') - 1, num('day'), zh, num('minute'), num('second'));
    const offsetMs = zonedAsUtcMs - utcMidnight.getTime();
    const startUtc = new Date(utcMidnight.getTime() - offsetMs);
    const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000 - 1);
    return { dateKey, startUtc, endUtc };
  } catch {
    const dateKey =
      explicitDateYYYYMMDD && /^\d{4}-\d{2}-\d{2}$/.test(explicitDateYYYYMMDD.trim())
        ? explicitDateYYYYMMDD.trim()
        : new Date().toISOString().slice(0, 10);
    return {
      dateKey,
      startUtc: new Date(`${dateKey}T00:00:00.000Z`),
      endUtc: new Date(`${dateKey}T23:59:59.999Z`),
    };
  }
}

export function resolveWorkspaceDateRange(
  timezone: string,
  rawRange?: string,
  customFrom?: string,
  customTo?: string,
): WorkspaceDateRangeBounds {
  const tz = timezone || 'Asia/Karachi';
  const todayKey = getWorkspaceTodayDateKey(tz);
  const normalized = (rawRange ?? 'today').trim().toLowerCase();

  // Explicit single YYYY-MM-DD date passed as range
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    const bounds = getWorkspaceDayBounds(tz, normalized);
    return {
      range: 'date',
      label: normalized,
      timezone: tz,
      fromDateKey: bounds.dateKey,
      toDateKey: bounds.dateKey,
      startUtc: bounds.startUtc,
      endUtc: bounds.endUtc,
    };
  }

  if (customFrom && /^\d{4}-\d{2}-\d{2}$/.test(customFrom.trim())) {
    const fromBounds = getWorkspaceDayBounds(tz, customFrom.trim());
    const toKey = customTo && /^\d{4}-\d{2}-\d{2}$/.test(customTo.trim()) ? customTo.trim() : fromBounds.dateKey;
    const toBounds = getWorkspaceDayBounds(tz, toKey);
    return {
      range: 'custom',
      label: fromBounds.dateKey === toBounds.dateKey ? fromBounds.dateKey : `${fromBounds.dateKey} to ${toBounds.dateKey}`,
      timezone: tz,
      fromDateKey: fromBounds.dateKey,
      toDateKey: toBounds.dateKey,
      startUtc: fromBounds.startUtc,
      endUtc: toBounds.endUtc,
    };
  }

  if (normalized === 'yesterday' || normalized === 'kal') {
    const yKey = shiftDateKey(todayKey, -1);
    const bounds = getWorkspaceDayBounds(tz, yKey);
    return {
      range: 'yesterday',
      label: `Yesterday (${yKey})`,
      timezone: tz,
      fromDateKey: yKey,
      toDateKey: yKey,
      startUtc: bounds.startUtc,
      endUtc: bounds.endUtc,
    };
  }

  if (normalized === '7d' || normalized === 'week' || normalized === 'weekly' || normalized === 'last_7_days' || normalized === 'hafta') {
    const fromKey = shiftDateKey(todayKey, -6);
    const fromBounds = getWorkspaceDayBounds(tz, fromKey);
    const toBounds = getWorkspaceDayBounds(tz, todayKey);
    return {
      range: '7d',
      label: `Last 7 days (${fromKey} to ${todayKey})`,
      timezone: tz,
      fromDateKey: fromKey,
      toDateKey: todayKey,
      startUtc: fromBounds.startUtc,
      endUtc: toBounds.endUtc,
    };
  }

  if (normalized === '30d' || normalized === 'month' || normalized === 'monthly' || normalized === 'last_30_days' || normalized === 'mahina') {
    const fromKey = shiftDateKey(todayKey, -29);
    const fromBounds = getWorkspaceDayBounds(tz, fromKey);
    const toBounds = getWorkspaceDayBounds(tz, todayKey);
    return {
      range: '30d',
      label: `Last 30 days (${fromKey} to ${todayKey})`,
      timezone: tz,
      fromDateKey: fromKey,
      toDateKey: todayKey,
      startUtc: fromBounds.startUtc,
      endUtc: toBounds.endUtc,
    };
  }

  const todayBounds = getWorkspaceDayBounds(tz, todayKey);
  return {
    range: 'today',
    label: `Today (${todayKey})`,
    timezone: tz,
    fromDateKey: todayKey,
    toDateKey: todayKey,
    startUtc: todayBounds.startUtc,
    endUtc: todayBounds.endUtc,
  };
}
