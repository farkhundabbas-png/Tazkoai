'use client';

import { getLanguageByCode } from '@tazko/shared';
import { create } from 'zustand';

export type NavView =
  | 'today'
  | 'inbox'
  | 'email'
  | 'mail_talk'
  | 'mail_inbox'
  | 'mail_calendar'
  | 'mail_dna'
  | 'orders'
  | 'khata'
  | 'dukan_hub'
  | 'nextgen'
  | 'ratelist'
  | 'riders'
  | 'brain'
  | 'channels'
  | 'contacts'
  | 'commitments'
  | 'team'
  | 'reports'
  | 'settings'
  | 'notifications'
  | 'admin';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  mode: 'PRO' | 'DUKAN' | 'PERSONAL_MAIL';
  businessCategory: 'RETAIL_SHOP' | 'WHOLESALER' | 'ONLINE_BRAND' | 'AGENCY_SERVICES' | 'PERSONAL' | 'PERSONAL_EXECUTIVE';
  isPersonalPrivate?: boolean;
  ownerUserId?: string | null;
  timezone?: string;
  defaultLanguage: string;
  currency: string;
  aiTrustMode: 'COPILOT' | 'AFTER_HOURS' | 'SMART_AUTOPILOT';
  aiEnabled: boolean;
  subscriptionTier: string;
  isDemoSeeded: boolean;
  onboardingCompleted: boolean;
  role: string;
  paymentAccountDetails?: string | null;
}

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  avatarInitials: string;
  isSuperAdmin: boolean;
  preferredLanguage: string;
}

export type NextGenSection = 'payments' | 'cash' | 'suppliers' | 'inventory' | 'quotes' | 'passbook' | 'boss';

interface UiState {
  activeView: NavView;
  nextGenSection: NextGenSection;
  activeWorkspaceId: string | null;
  selectedConversationId: string | null;
  language: string;
  theme: 'light' | 'dark';
  askAiOpen: boolean;
  langPickerOpen: boolean;
  toastMessage: string | null;
  setActiveView: (view: NavView) => void;
  setNextGenSection: (section: NextGenSection) => void;
  navigateToFeature: (view: NavView, section?: NextGenSection) => void;
  setActiveWorkspaceId: (id: string | null) => void;
  setSelectedConversationId: (id: string | null) => void;
  setLanguage: (code: string) => void;
  toggleTheme: () => void;
  setAskAiOpen: (open: boolean) => void;
  setLangPickerOpen: (open: boolean) => void;
  showToast: (msg: string) => void;
}

export function wipeAllOfflineBriefingClientCaches() {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith('tazko_offline_briefing_')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

export const useUiStore = create<UiState>((set) => ({
  activeView: 'today',
  nextGenSection: 'payments',
  activeWorkspaceId: null,
  selectedConversationId: null,
  language: 'ur',
  theme: 'light',
  askAiOpen: false,
  langPickerOpen: false,
  toastMessage: null,
  setActiveView: (activeView) => set({ activeView }),
  setNextGenSection: (nextGenSection) => set({ nextGenSection }),
  navigateToFeature: (activeView, section) =>
    set((s) => ({ activeView, nextGenSection: section ?? s.nextGenSection })),
  setActiveWorkspaceId: (activeWorkspaceId) => {
    wipeAllOfflineBriefingClientCaches();
    set({ activeWorkspaceId, selectedConversationId: null });
  },
  setSelectedConversationId: (selectedConversationId) => set({ selectedConversationId }),
  setLanguage: (language) => {
    if (typeof document !== 'undefined') {
      const meta = getLanguageByCode(language);
      document.documentElement.dir = meta.rtl ? 'rtl' : 'ltr';
      document.documentElement.lang = meta.code;
    }
    set({ language });
  },
  toggleTheme: () =>
    set((s) => {
      const next = s.theme === 'light' ? 'dark' : 'light';
      if (typeof document !== 'undefined') {
        if (next === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
        else document.documentElement.removeAttribute('data-theme');
      }
      return { theme: next };
    }),
  setAskAiOpen: (askAiOpen) => set({ askAiOpen }),
  setLangPickerOpen: (langPickerOpen) => set({ langPickerOpen }),
  showToast: (toastMessage) => {
    set({ toastMessage });
    setTimeout(() => set((s) => (s.toastMessage === toastMessage ? { toastMessage: null } : s)), 3800);
  },
}));
