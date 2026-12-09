import { Decimal } from 'decimal.js';

export type WorkspaceRole =
  | 'SUPER_ADMIN'
  | 'OWNER'
  | 'ADMIN'
  | 'MANAGER'
  | 'AGENT'
  | 'SHOPKEEPER'
  | 'RIDER'
  | 'VIEWER';

export type Permission =
  | 'platform:admin'
  | 'workspace:manage'
  | 'team:manage'
  | 'channels:manage'
  | 'inbox:read'
  | 'inbox:reply'
  | 'inbox:note'
  | 'inbox:assign'
  | 'orders:read'
  | 'orders:write'
  | 'khata:read'
  | 'khata:write'
  | 'ratelist:read'
  | 'ratelist:write'
  | 'riders:manage'
  | 'rider:deliver'
  | 'ai:use'
  | 'ai:configure'
  | 'reports:read';

const ALL_WORKSPACE_PERMISSIONS: Permission[] = [
  'workspace:manage',
  'team:manage',
  'channels:manage',
  'inbox:read',
  'inbox:reply',
  'inbox:note',
  'inbox:assign',
  'orders:read',
  'orders:write',
  'khata:read',
  'khata:write',
  'ratelist:read',
  'ratelist:write',
  'riders:manage',
  'rider:deliver',
  'ai:use',
  'ai:configure',
  'reports:read',
];

export const ROLE_PERMISSIONS: Record<WorkspaceRole, readonly Permission[]> = {
  SUPER_ADMIN: ['platform:admin', ...ALL_WORKSPACE_PERMISSIONS],
  OWNER: ALL_WORKSPACE_PERMISSIONS,
  ADMIN: ALL_WORKSPACE_PERMISSIONS,
  MANAGER: [
    'inbox:read',
    'inbox:reply',
    'inbox:note',
    'inbox:assign',
    'orders:read',
    'orders:write',
    'khata:read',
    'khata:write',
    'ratelist:read',
    'ratelist:write',
    'riders:manage',
    'ai:use',
    'reports:read',
  ],
  SHOPKEEPER: [
    'channels:manage',
    'inbox:read',
    'inbox:reply',
    'inbox:note',
    'orders:read',
    'orders:write',
    'khata:read',
    'khata:write',
    'ratelist:read',
    'ratelist:write',
    'riders:manage',
    'ai:use',
    'reports:read',
  ],
  AGENT: [
    'inbox:read',
    'inbox:reply',
    'inbox:note',
    'orders:read',
    'orders:write',
    'khata:read',
    'ratelist:read',
    'ai:use',
  ],
  RIDER: ['rider:deliver'],
  VIEWER: ['inbox:read', 'orders:read', 'khata:read', 'ratelist:read', 'reports:read'],
};

export function hasPermission(role: WorkspaceRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

// ============================================================================
// Slash Command Parser
// ============================================================================

export type ChannelProvider =
  | 'WHATSAPP'
  | 'TELEGRAM'
  | 'WEBCHAT'
  | 'MESSENGER'
  | 'INSTAGRAM'
  | 'GMAIL'
  | 'OUTLOOK'
  | 'SMS'
  | 'LINKEDIN'
  | 'X_DM';

export const SLASH_TO_CHANNEL: Record<string, ChannelProvider> = {
  '/whatsapp': 'WHATSAPP',
  '/wa': 'WHATSAPP',
  '/tg': 'TELEGRAM',
  '/telegram': 'TELEGRAM',
  '/webchat': 'WEBCHAT',
  '/fb': 'MESSENGER',
  '/messenger': 'MESSENGER',
  '/ig': 'INSTAGRAM',
  '/instagram': 'INSTAGRAM',
  '/email': 'GMAIL',
  '/gmail': 'GMAIL',
  '/outlook': 'OUTLOOK',
  '/sms': 'SMS',
  '/linkedin': 'LINKEDIN',
  '/x': 'X_DM',
};

export interface ParsedSlashCommand {
  kind: 'channel' | 'note' | 'multi' | 'plain';
  rawCommand?: string;
  channel?: ChannelProvider;
  targetQuery?: string;
  body: string;
}

export function parseSlashCommand(input: string, knownContactNames: string[] = []): ParsedSlashCommand {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) {
    return { kind: 'plain', body: trimmed };
  }

  const spaceIdx = trimmed.indexOf(' ');
  const cmd = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

  if (cmd === '/note') {
    return { kind: 'note', rawCommand: '/note', body: rest };
  }
  if (cmd === '/multi') {
    return { kind: 'multi', rawCommand: '/multi', body: rest };
  }

  const channel = SLASH_TO_CHANNEL[cmd];
  if (!channel) {
    return { kind: 'plain', body: trimmed };
  }

  if (!rest) {
    return { kind: 'channel', rawCommand: cmd, channel, body: '' };
  }

  // 1. Match full contact name prefix first (longest first, case-insensitive)
  const sortedNames = [...knownContactNames]
    .filter((n) => n.trim().length > 0)
    .sort((a, b) => b.length - a.length);

  const lowerRest = rest.toLowerCase();
  for (const name of sortedNames) {
    const lowerCand = name.toLowerCase();
    if (lowerRest === lowerCand) {
      return { kind: 'channel', rawCommand: cmd, channel, targetQuery: name, body: '' };
    }
    if (lowerRest.startsWith(`${lowerCand} `)) {
      return {
        kind: 'channel',
        rawCommand: cmd,
        channel,
        targetQuery: name,
        body: rest.slice(name.length).trim(),
      };
    }
  }

  // 2. Match first-token ONLY if unambiguous (exactly 1 contact shares that first name)
  const firstSpace = rest.indexOf(' ');
  const firstWord = firstSpace === -1 ? rest : rest.slice(0, firstSpace);
  const firstWordMatches = sortedNames.filter((n) => (n.split(/\s+/)[0] ?? '').toLowerCase() === firstWord.toLowerCase());
  if (firstWordMatches.length === 1) {
    return {
      kind: 'channel',
      rawCommand: cmd,
      channel,
      targetQuery: firstWordMatches[0],
      body: firstSpace === -1 ? '' : rest.slice(firstSpace + 1).trim(),
    };
  }

  // 3. Fallback: pass raw first token as targetQuery so controller catches ambiguous/unknown matches safely
  if (firstSpace !== -1) {
    return {
      kind: 'channel',
      rawCommand: cmd,
      channel,
      targetQuery: firstWord,
      body: rest.slice(firstSpace + 1).trim(),
    };
  }

  return { kind: 'channel', rawCommand: cmd, channel, body: rest };
}

// ============================================================================
// Deterministic Money Arithmetic (Zero Floating-Point Errors — Decimal.js)
// ============================================================================

export function toDecimal(value: string | number | Decimal): Decimal {
  return new Decimal(value);
}

export function roundMoney(value: string | number | Decimal): string {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function addMoney(a: string | number | Decimal, b: string | number | Decimal): string {
  return roundMoney(new Decimal(a).plus(new Decimal(b)));
}

export function subMoney(a: string | number | Decimal, b: string | number | Decimal): string {
  return roundMoney(new Decimal(a).minus(new Decimal(b)));
}

export function mulMoney(a: string | number | Decimal, b: string | number | Decimal): string {
  return roundMoney(new Decimal(a).times(new Decimal(b)));
}

export function formatCurrency(amount: string | number | Decimal, currency = 'PKR'): string {
  const num = Number(roundMoney(amount));
  if (currency === 'PKR') {
    return `Rs. ${num.toLocaleString('en-PK', { minimumFractionDigits: num % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
  }
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(num);
}

export * from './languages.js';
export * from './entitlements.js';
