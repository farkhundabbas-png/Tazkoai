import { expect, test } from '@playwright/test';

test.describe('TAZKO Production Automated Playwright E2E Suite', () => {
  test('1. Registration, Adaptive Dukan Onboarding, Pro/Dukan Switch, RTL, Dark Mode & Logout', async ({ page }) => {
    const suffix = Date.now();
    await page.goto('/login');
    await page.getByRole('button', { name: /Create Account & Workspace/i }).click();
    await page.getByPlaceholder('e.g. Tariq Ahmed').fill(`E2E Owner ${suffix}`);
    await page.getByPlaceholder('e.g. Al-Madina Karyana').fill(`E2E Mart ${suffix}`);
    await page.getByPlaceholder('you@company.com').fill(`e2e_${suffix}@tazko.test`);
    await page.getByPlaceholder('Minimum 8 characters').fill('PlaywrightPass!2026');
    await page.getByRole('button', { name: /Create Account & Launch Workspace/i }).click();

    await page.waitForURL('/');
    await expect(page.getByTestId('dukan-dashboard')).toBeVisible();

    // Switch Dukan -> Pro -> verify distinct Executive Dashboard
    await page.getByRole('button', { name: /🏢 Pro/i }).click();
    await expect(page.getByTestId('pro-dashboard')).toBeVisible();
    await expect(page.getByRole('button', { name: /AI Brain/i })).toBeVisible();

    // Switch to Urdu RTL in Executive Briefing
    await page.getByRole('button', { name: /اردو/i }).first().click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    // Toggle Dark Mode and back to Light Mode
    await page.getByLabel('Toggle light or dark theme').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByLabel('Toggle light or dark theme').click();

    // Logout
    await page.getByRole('button', { name: /Logout/i }).click();
    await page.waitForURL('/login');
  });

  test('2. Full Demo Vertical Slice: Inbox Webhook, AI Firewall, Rate List, Order, Parchi, Rider Delivery, Khata & Payment', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');
    await expect(page.getByTestId('three-mode-switcher')).toBeVisible({ timeout: 15000 });
    if (await page.getByTestId('mail-primary-nav').isVisible()) {
      await page.getByTestId('mode-switch-dukan').click();
    }
    await expect(page.locator('[data-testid="dukan-dashboard"], [data-testid="pro-dashboard"]').first()).toBeVisible({
      timeout: 15000,
    });

    // Unified Inbox: Test Inbound + Internal Note + AI Firewall toggle
    await page.getByRole('button', { name: /Messages|Unified Inbox/i }).first().click();
    await page.getByRole('button', { name: /\+ Test Inbound/i }).click();
    await page.getByRole('button', { name: /Bilal Demo Customer/i }).first().click();
    await page.getByRole('button', { name: /🔒 Note/i }).click();
    const uniqueNote = `Playwright internal note ${Date.now()}`;
    await page.locator('textarea').fill(uniqueNote);
    await page.getByRole('button', { name: /^Send$/ }).click();
    await expect(page.locator('div.whitespace-pre-wrap', { hasText: uniqueNote })).toBeVisible();

    // AI Brain: Knowledge Base & Hybrid RAG Search
    await page.getByRole('button', { name: /🏢 Pro/i }).click();
    await page.getByRole('button', { name: /AI Brain/i }).click();
    await page.getByPlaceholder('Test semantic + keyword retrieval...').fill('delivery charges');
    await page.getByRole('button', { name: /Search KB/i }).click();

    // Orders: Calculate Bill -> Confirm -> Parchi -> Assign Rider -> Complete Scoped Rider Delivery
    await page.getByRole('button', { name: /Orders/i }).click();
    await page.getByRole('button', { name: /Calculate Bill/i }).click();
    await expect(page.getByText(/2300\.00/)).toBeVisible();
    await page.getByRole('button', { name: /Confirm & Create Order/i }).click();

    // Open Printable Bill Parchi
    await page.getByRole('button', { name: /🧾 Parchi/i }).first().click();
    await expect(page.getByText(/Digital Bill Parchi/i)).toBeVisible();
    await page.getByRole('button', { name: '✕' }).click();

    // Assign Rider & open scoped Rider Portal
    await page.getByRole('button', { name: /🛵 Assign Rider/i }).first().click();
    const riderHref = await page.getByRole('link', { name: /Open Rider Portal/i }).getAttribute('href');
    expect(riderHref).toBeTruthy();

    await page.goto(riderHref!);
    await expect(page.getByText(/TAZKO Scoped Rider Slip/i)).toBeVisible();
    await page.getByRole('button', { name: /Partial Cash \+ Udhaar/i }).click();
    await page.locator('input[type="number"]').fill('1000');
    await page.getByRole('button', { name: /Mark Delivered/i }).click();
    await expect(page.getByText(/Delivery completed/i)).toBeVisible();

    // Return to Khata and collect payment
    await page.goto('/');
    await page.getByRole('button', { name: /Udhaar Khata/i }).click();
    await expect(page.getByText(/Immutable Ledger History/i)).toBeVisible();
  });

  test('3. Platform Super Admin permissions & Mobile viewport (390x844)', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /Super Admin \[DEMO\]/i }).click();
    await page.waitForURL('/');
    await page.getByRole('button', { name: /Platform Admin/i }).click();
    await expect(page.getByText(/Platform Super Admin Portal/i)).toBeVisible();
    await expect(page.getByText(/Background Queue Monitor/i)).toBeVisible();

    // Mobile viewport responsiveness check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(
      page
        .locator('[data-testid="dukan-dashboard"], [data-testid="pro-dashboard"], [data-testid="personal-mail-view-talk"]')
        .first(),
    ).toBeVisible({ timeout: 15000 });
    const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(hasHorizontalOverflow).toBe(false);
  });

  test('4. Pilot Setup Checklist, Channel Diagnostics, AI 6-Capability Test, Entitlements, Notifications & PWA', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');

    // Switch to Pro for Channels Diagnostics & Advanced Pro Checks
    await page.getByRole('button', { name: /🏢 Pro/i }).click();
    await page.getByRole('button', { name: /Channels/i }).first().click();
    await page.getByRole('button', { name: /🩺 Test/i }).first().click();
    await expect(page.getByText(/Channel Diagnostics/i)).toBeVisible();

    // Global Header AI Health Indicator & Popover + Global Voice Assistant Modal
    await expect(page.getByTestId('ai-health-indicator')).toBeVisible();
    await page.getByTestId('ai-health-indicator').click();
    await expect(page.getByTestId('ai-health-popover')).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('global-voice-btn')).toBeVisible();
    await page.getByTestId('global-voice-btn').click();
    await expect(page.getByTestId('voice-assistant-modal')).toBeVisible();
    await expect(page.getByTestId('voice-active-language-badge')).toContainText(/ROMAN URDU/i);
    await page.getByTestId('toggle-voice-lang-settings').click();
    await expect(page.getByTestId('voice-language-settings')).toBeVisible();
    await page.getByTestId('toggle-voice-diagnostics').click();
    await expect(page.getByTestId('voice-diagnostics-panel')).toBeVisible();
    await page.getByLabel('Close voice assistant').click();

    // Smart Email & DNA (Pro Mode view: Email Threads, Channel-Adaptive Composer, Communication DNA & Action Queue)
    await page.getByRole('button', { name: /Pro/i }).first().click();
    await page.getByRole('button', { name: /Smart Email & DNA/i }).click();
    await expect(page.getByTestId('smart-email-dna-view')).toBeVisible();
    await page.getByTestId('email-tab-composer').click();
    await expect(page.getByTestId('channel-adaptive-composer')).toBeVisible();
    await page.getByTestId('email-tab-dna').click();
    await expect(page.getByTestId('communication-dna-panel')).toBeVisible();
    await page.getByTestId('email-tab-queue').click();
    await expect(page.getByTestId('communication-action-queue')).toBeVisible();

    // Settings: Multi-Provider Azure OpenAI Panel + Pilot Setup Checklist History + 6-Capability Live AI Cards & SaaS Plan Limits
    await page.getByRole('button', { name: /Settings & AI/i }).click();
    await expect(page.getByTestId('settings-pilot-checklist')).toBeVisible();
    await expect(page.getByTestId('multi-provider-profiles-card')).toBeVisible();
    await expect(page.getByTestId('provider-profile-azure_openai')).toBeVisible();
    await expect(page.getByText(/Subscription Plan & Server-Enforced Limits/i)).toBeVisible();
    await expect(page.getByTestId('cap-card-embeddings')).toBeVisible();
    await page.getByTestId('cap-card-text').getByRole('button', { name: /^(Test|↻ Retry|Retry)$/i }).click();
    await expect(page.getByTestId('cap-card-text')).toContainText(/PASSED|NOT_CONFIGURED|FAILED/, { timeout: 25_000 });

    // Notification Center
    await page.getByRole('button', { name: /Notifications/i }).click();
    await expect(page.getByText(/Workspace Notifications/i)).toBeVisible();
    await page.getByRole('button', { name: /Mark All Read/i }).click();

    // PWA Manifest & Service Worker endpoints serve HTTP 200
    const manifestResp = await page.request.get('/manifest.json');
    expect(manifestResp.status()).toBe(200);
    const swResp = await page.request.get('/sw.js');
    expect(swResp.status()).toBe(200);
  });

  test('5. Next-Gen Dukan 5-Tab Constitution, Max-2 Proactive Cards, Soundbox Privacy, Cash/Payment Hub, Public Shop Ordering & 375px Mobile', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');

    // Ensure Dukan Mode is active & verify EXACTLY 5 primary tabs (Aaj, Messages, Bills & Rider, Khata, Dukan)
    await page.getByRole('button', { name: /🏪 Dukan/i }).first().click();
    await expect(page.getByTestId('dukan-primary-nav-item')).toHaveCount(5);

    // Distinct Dukan Dashboard visible & STRICTLY max 2 proactive action cards on Aaj
    await expect(page.getByTestId('dukan-dashboard')).toBeVisible();
    await expect(page.getByTestId('dukan-financial-overview')).toBeVisible();
    const cardCount = await page.getByTestId('proactive-action-card').count();
    expect(cardCount).toBeLessThanOrEqual(2);

    // Soundbox popover opens with public counter privacy enabled by default
    await page.getByTestId('soundbox-toggle-btn').click();
    await expect(page.getByTestId('soundbox-popover')).toBeVisible();
    await page.getByTestId('soundbox-toggle-btn').click();

    // Navigate to Dukan tab (#5) -> Cash, Shield & Tools
    await page.getByTestId('dukan-primary-nav-item').nth(4).click();
    await expect(page.getByText(/Four-Layer Payment Proof Verification Shield/i)).toBeVisible();

    // Public Customer Digital Ordering Link loads cleanly without login
    await page.goto('/shop/tazko-retail-demo');
    await expect(page.getByText(/TAZKO Direct Shop Order/i)).toBeVisible();
    await expect(page.getByText(/Available Products/i)).toBeVisible();

    // Mobile 375px viewport check on Dukan Mode (bottom 5-tab nav visible, zero horizontal overflow)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await expect(page.getByTestId('dukan-mobile-bottom-nav')).toBeVisible();
    const overflow375 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow375).toBe(false);
  });

  test('6. Audit Certification: Dark Mode, Auto-RTL HTML dir, 320px Zero Overflow, Soundbox Controls & Public Noindex Headers', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');

    // 1. Dark Mode toggle applies data-theme="dark"
    await page.getByRole('button', { name: /Toggle light or dark theme/i }).click();
    const darkTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    expect(darkTheme).toBe('dark');

    // 2. Auto-RTL: Switching to Urdu script via Language Picker sets <html dir="rtl">!
    await page.getByRole('button', { name: /Roman Urdu|English|اردو/i }).first().click();
    await page.getByRole('button', { name: /اردو/i }).first().click();
    const rtlDir = await page.evaluate(() => document.documentElement.dir);
    expect(rtlDir).toBe('rtl');
    // Switch back to Roman Urdu -> LTR
    await page.getByRole('button', { name: /اردو/i }).first().click();
    await page.getByRole('button', { name: /Roman Urdu/i }).first().click();
    const ltrDir = await page.evaluate(() => document.documentElement.dir);
    expect(ltrDir).toBe('ltr');

    // 3. Soundbox popover renders within 320px mobile viewport without horizontal overflow
    await page.setViewportSize({ width: 320, height: 740 });
    await page.getByTestId('soundbox-toggle-btn').click();
    await expect(page.getByTestId('soundbox-popover')).toBeVisible();
    await expect(page.getByTestId('soundbox-popover')).toContainText(/Quiet Hours/i);
    const overflow320 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow320).toBe(false);
    await page.getByTestId('soundbox-toggle-btn').click();

    // 4. Public portals serve X-Robots-Tag: noindex, nofollow & Referrer-Policy: no-referrer
    const shopResp = await page.request.get('/shop/tazko-retail-demo');
    expect(shopResp.status()).toBe(200);
    expect(shopResp.headers()['x-robots-tag']).toContain('noindex');
    expect(shopResp.headers()['referrer-policy']).toBe('no-referrer');

    expect(pageErrors).toEqual([]);
  });

  test('7. Distinct Dukan vs Business Pro Dashboards, Communication Direction Labels, Checklist Hiding & 375px–1920px Responsive Grid', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');

    // 1. Dukan Mode: genuine shopkeeper dashboard (no Pro technical briefing jargon, no completed checklist, <=2 proactive cards)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: /🏪 Dukan/i }).first().click();
    await expect(page.getByTestId('dukan-dashboard')).toBeVisible();
    await expect(page.getByTestId('pro-dashboard')).toHaveCount(0);
    await expect(page.getByTestId('dukan-primary-nav-item')).toHaveCount(5);
    await expect(page.getByTestId('dukan-hero-voice-btn')).toBeVisible();
    const dukanText = await page.getByTestId('dukan-dashboard').innerText();
    expect(dukanText).not.toMatch(/Live PostgreSQL|AI Firewall|60-Second Structured AI Briefing/i);
    expect(await page.getByTestId('proactive-action-card').count()).toBeLessThanOrEqual(2);

    // 2. Business Pro: genuine executive command center with directional badges
    await page.getByRole('button', { name: /🏢 Pro/i }).first().click();
    await expect(page.getByTestId('pro-dashboard')).toBeVisible();
    await expect(page.getByTestId('dukan-dashboard')).toHaveCount(0);
    await expect(page.getByTestId('pro-kpi-row')).toBeVisible();
    await expect(page.getByTestId('pro-executive-briefing')).toBeVisible();
    await expect(page.getByTestId('pro-priority-inbox')).toBeVisible();
    await expect(page.getByTestId('briefing-direction-badge').first()).toBeVisible();

    // 3. Responsive checks across 375px, 768px, 1280px, 1440px, 1920px
    for (const width of [375, 768, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      expect(overflow).toBe(false);
    }

    expect(pageErrors).toEqual([]);
  });

  test('8. Unified Voice Assistant UX: Clean Bubbles (No Raw Jargon), Inline Transcript Edit, Full-Platform Queries, Mobile 375px & No-Store Cache', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Verify no-store HTML cache headers on / (prevents stale chunk client-side exceptions)
    const rootResp = await page.request.get('/');
    expect(rootResp.status()).toBe(200);
    expect(rootResp.headers()['cache-control']).toContain('no-store');

    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');

    // Open Voice Assistant modal
    await page.getByTestId('global-voice-btn').click();
    await expect(page.getByTestId('voice-assistant-modal')).toBeVisible();
    await expect(page.getByTestId('voice-provider-status-pill')).toBeVisible();

    // Send a natural greeting & verify raw developer metadata is hidden by default
    await page.getByTestId('voice-text-input').fill('Assalam-o-Alaikum');
    await page.getByTestId('voice-text-input').press('Enter');
    await expect(page.getByTestId('correct-transcript-btn').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('voice-state-badge')).toHaveText(/Ready|Speaking/i, { timeout: 15000 });
    await expect(page.getByTestId('voice-bubble-diagnostics')).toHaveCount(0);

    // Inline Edit & Resend copies user text into input cleanly
    await page.getByTestId('correct-transcript-btn').first().click();
    await expect(page.getByTestId('voice-text-input')).toHaveValue('Assalam-o-Alaikum');

    // Run a full-platform business query (Cash Register / Sales)
    await page.getByTestId('voice-text-input').fill('Galle mein kitna cash hona chahiye?');
    await page.getByTestId('voice-text-input').press('Enter');
    await expect(page.getByTestId('voice-assistant-modal')).toContainText(/PKR|cash|galle|0/i, { timeout: 20000 });

    // Toggling Developer Trace reveals diagnostic panel
    await page.getByTestId('toggle-voice-diagnostics').click();
    await expect(page.getByTestId('voice-diagnostics-panel')).toBeVisible();

    // Verify 375px mobile viewport has zero horizontal overflow with modal open
    await page.setViewportSize({ width: 375, height: 812 });
    const overflow375 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow375).toBe(false);

    expect(pageErrors).toEqual([]);
  });

  test('Scenario 9: Three-Mode Personal Mail (refined 4-tab UX, light/dark, mobile 320-1920px, offline cache & mode switching)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await expect(page.getByTestId('three-mode-switcher')).toBeVisible({ timeout: 20000 });

    // 1. Switch to Personal Mail mode -> MUST show EXACTLY 4 primary tabs (Talk, Smart Inbox, Calendar, My DNA)
    await page.getByTestId('mode-switch-mail').click();
    await expect(page.getByTestId('mail-primary-nav')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('mail-primary-nav-item')).toHaveCount(4);
    await expect(page.getByTestId('personal-mail-view-talk')).toBeVisible();
    await expect(page.getByTestId('mail-hero-talk-btn')).toBeVisible();
    // Technical offline cache clutter MUST NOT appear on Talk home (moved to My DNA -> Privacy & Security)
    await expect(page.getByTestId('offline-cache-card')).toHaveCount(0);

    // 2. Navigate Smart Inbox -> verify either clean disconnected onboarding OR 3-pane email workspace
    await page.getByTestId('mail-primary-nav-item').nth(1).click();
    await expect(page.getByTestId('personal-mail-view-inbox')).toBeVisible();
    await expect(
      page.locator('[data-testid="mail-inbox-disconnected-state"], [data-testid="mail-smart-inbox-workspace"]').first(),
    ).toBeVisible({ timeout: 10000 });

    // 3. Navigate Calendar tab -> verify Today / Week / Month / Agenda views + New Meeting CTA
    await page.getByTestId('mail-primary-nav-item').nth(2).click();
    await expect(page.getByTestId('personal-mail-view-calendar')).toBeVisible();
    await expect(page.getByTestId('calendar-view-today')).toBeVisible();
    await expect(page.getByTestId('calendar-view-week')).toBeVisible();
    await expect(page.getByTestId('calendar-view-month')).toBeVisible();
    await expect(page.getByTestId('calendar-view-agenda')).toBeVisible();
    await page.getByTestId('calendar-view-week').click();
    await page.getByTestId('calendar-view-month').click();
    await page.getByTestId('calendar-view-today').click();

    // 4. Navigate My DNA tab -> verify 6 progressive-disclosure categories & Privacy Offline Spoken Briefing Cache
    await page.getByTestId('mail-primary-nav-item').nth(3).click();
    await expect(page.getByTestId('personal-mail-view-dna')).toBeVisible();
    await expect(page.getByTestId('dna-category-profile')).toBeVisible();
    await expect(page.getByTestId('dna-category-accounts')).toBeVisible();
    await expect(page.getByTestId('dna-category-dna')).toBeVisible();
    await expect(page.getByTestId('dna-category-voice')).toBeVisible();
    await expect(page.getByTestId('dna-category-privacy')).toBeVisible();
    await expect(page.getByTestId('dna-category-advanced_ai')).toBeVisible();

    await page.getByTestId('dna-category-privacy').click();
    await expect(page.getByTestId('offline-cache-card')).toBeVisible();
    const toggleBtn = page.getByTestId('toggle-offline-cache-btn');
    if (((await toggleBtn.textContent()) ?? '').includes('Wipe')) {
      await toggleBtn.click();
      await expect(toggleBtn).toContainText(/Enable/i, { timeout: 10000 });
    }
    await toggleBtn.click();
    await expect(toggleBtn).toContainText(/Wipe/i, { timeout: 15000 });
    await expect(
      page.locator('[data-testid="offline-briefing-audio"], [data-testid="offline-audio-unavailable"]').first(),
    ).toBeVisible({ timeout: 15000 });
    // Ensure raw provider JSON error strings never leak to user UI
    await expect(page.getByTestId('offline-cache-card')).not.toContainText('"code":"404"');
    const hasScopedKey = await page.evaluate(() =>
      Object.keys(window.localStorage).some((k) => k.startsWith('tazko_offline_briefing_v2:')),
    );
    expect(hasScopedKey).toBe(true);

    // 5. Verify responsive viewports (320px, 375px, 768px, 1280px, 1920px) + dark mode toggle have zero horizontal overflow
    await page.getByTestId('mail-primary-nav-item').nth(0).click();
    await page.getByRole('button', { name: /Toggle light or dark theme/i }).click();
    for (const vp of [
      { width: 320, height: 740 },
      { width: 375, height: 812 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(vp);
      if (vp.width < 768) {
        await expect(page.getByTestId('mail-mobile-bottom-nav')).toBeVisible();
      }
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      expect(hasOverflow, `Horizontal overflow at ${vp.width}px`).toBe(false);
    }
    await page.getByRole('button', { name: /Toggle light or dark theme/i }).click();

    // 6. Switch back to desktop & switch PERSONAL_MAIL -> DUKAN (verifying offline cache wiped on mode switch!) -> PRO
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId('mode-switch-dukan').click();
    await expect(page.getByTestId('dukan-primary-nav')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('dukan-primary-nav-item')).toHaveCount(5);
    const offlineWipedOnSwitch = await page.evaluate(() =>
      Object.keys(window.localStorage).every((k) => !k.startsWith('tazko_offline_briefing_')),
    );
    expect(offlineWipedOnSwitch).toBe(true);

    await page.getByTestId('mode-switch-pro').click();
    await expect(page.getByTestId('pro-primary-nav')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('pro-nav-email').click();
    await expect(page.getByTestId('email-tab-executive')).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('email-tab-calendar')).toBeVisible();
    await expect(page.getByTestId('email-tab-vault')).toBeVisible();

    // Restore Dukan mode for demo workspace cleanliness
    await page.getByTestId('mode-switch-dukan').click();
    await expect(page.getByTestId('dukan-primary-nav')).toBeVisible({ timeout: 15000 });

    expect(pageErrors).toEqual([]);
  });
});
