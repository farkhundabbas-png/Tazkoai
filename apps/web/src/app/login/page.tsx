'use client';

import { apiFetch } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

type BusinessCategory = 'PERSONAL' | 'RETAIL_SHOP' | 'WHOLESALER' | 'ONLINE_BRAND' | 'AGENCY_SERVICES';

const BUSINESS_CARDS: Array<{
  id: BusinessCategory;
  emoji: string;
  title: string;
  modeLabel: string;
  desc: string;
}> = [
  {
    id: 'PERSONAL',
    emoji: '✉️',
    title: 'Personal Mail & Executive Chief of Staff',
    modeLabel: 'Personal Mail Mode',
    desc: 'Private voice-first Email, Calendar scheduling, Attachment X-Ray, Vault & DNA',
  },
  {
    id: 'RETAIL_SHOP',
    emoji: '🏪',
    title: 'Retail Shop / Pharmacy / Mart',
    modeLabel: 'Simple Dukan Mode',
    desc: 'Voice orders, Rate List Auto-Bill, Rider Proof & Udhaar Khata',
  },
  {
    id: 'WHOLESALER',
    emoji: '🏭',
    title: 'Wholesaler / Distributor / Mandi',
    modeLabel: 'Dukan / Trade Mode',
    desc: 'Bulk quotes, party credit ledger, credit limits & dispatch slips',
  },
  {
    id: 'ONLINE_BRAND',
    emoji: '🛍️',
    title: 'Online Brand / E-Commerce',
    modeLabel: 'Business Pro Mode',
    desc: 'Omnichannel DMs, order pipeline, CSV export & 24h window guard',
  },
  {
    id: 'AGENCY_SERVICES',
    emoji: '💼',
    title: 'Agency / Real Estate / Services',
    modeLabel: 'Business Pro Mode',
    desc: 'All channels, team assignment, internal notes, AI Brain & commitments',
  },
];

export default function LoginPage() {
  const router = useRouter();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [businessCategory, setBusinessCategory] = useState<BusinessCategory>('RETAIL_SHOP');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showDemoButtons, setShowDemoButtons] = useState(false);

  useEffect(() => {
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocal || process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === 'true') {
      setShowDemoButtons(true);
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (tab === 'login') {
        const res = await apiFetch<{ token: string }>('/api/v1/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        window.localStorage.setItem('tazko_token', res.token);
      } else {
        const res = await apiFetch<{ token: string }>('/api/v1/auth/register', {
          method: 'POST',
          body: { name, email, password, workspaceName, businessCategory },
        });
        window.localStorage.setItem('tazko_token', res.token);
      }
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function loginDemo(demoEmail: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>('/api/v1/auth/login', {
        method: 'POST',
        body: { email: demoEmail, password: 'TazkoDemo!2026' },
      });
      window.localStorage.setItem('tazko_token', res.token);
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--bg-app)' }}>
      <div className="w-full max-w-xl tazko-card p-6 sm:p-8 shadow-lg">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-xl tazko-brand-logo flex items-center justify-center text-white font-bold text-xl">
            ⚡
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
              TAZKO <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 ml-1">Production</span>
            </h1>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              AI Communication Chief of Staff & Adaptive Business OS
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl mb-6" style={{ background: 'var(--bg-subtle)' }}>
          <button
            type="button"
            onClick={() => setTab('login')}
            className={`py-2 rounded-lg text-sm font-semibold transition ${
              tab === 'login' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setTab('register')}
            className={`py-2 rounded-lg text-sm font-semibold transition ${
              tab === 'register' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600'
            }`}
          >
            Create Account & Workspace
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl text-sm font-medium bg-rose-50 text-rose-700 border border-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {tab === 'register' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Your Name</label>
                  <input
                    className="w-full px-3 py-2 text-sm tazko-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Tariq Ahmed"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Business / Shop Name</label>
                  <input
                    className="w-full px-3 py-2 text-sm tazko-input"
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    placeholder="e.g. Al-Madina Karyana"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-2">Select Your Business Type (Adaptive Onboarding)</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {BUSINESS_CARDS.map((card) => {
                    const selected = businessCategory === card.id;
                    return (
                      <button
                        type="button"
                        key={card.id}
                        onClick={() => setBusinessCategory(card.id)}
                        className={`text-left p-3 rounded-xl border transition ${
                          selected
                            ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-200'
                            : 'border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-lg">{card.emoji}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                            {card.modeLabel}
                          </span>
                        </div>
                        <div className="text-xs font-bold">{card.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{card.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-semibold mb-1">Email</label>
            <input
              type="email"
              className="w-full px-3 py-2 text-sm tazko-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Password</label>
            <input
              type="password"
              className="w-full px-3 py-2 text-sm tazko-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              required
              minLength={8}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl font-semibold text-sm text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 transition"
          >
            {loading ? 'Please wait...' : tab === 'login' ? 'Sign In to TAZKO' : 'Create Account & Launch Workspace'}
          </button>
        </form>

        {showDemoButtons && (
          <div className="mt-6 pt-5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="text-[11px] font-semibold uppercase tracking-wide mb-2.5" style={{ color: 'var(--text-muted)' }}>
              Local Development Seeded Demo Accounts (Synthetic Data Only)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => loginDemo('owner@tazko.demo')}
                className="px-3 py-2 rounded-lg text-xs font-semibold border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              >
                🏪 Owner [DEMO]
              </button>
              <button
                type="button"
                onClick={() => loginDemo('agent@tazko.demo')}
                className="px-3 py-2 rounded-lg text-xs font-semibold border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
              >
                🎧 Agent [DEMO]
              </button>
              <button
                type="button"
                onClick={() => loginDemo('admin@tazko.demo')}
                className="px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200"
              >
                🛡️ Super Admin [DEMO]
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
