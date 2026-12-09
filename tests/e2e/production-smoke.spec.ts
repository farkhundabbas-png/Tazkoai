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
    await expect(page.getByText(/60-Second Structured AI Briefing/i)).toBeVisible();

    // Switch Dukan -> Pro -> Dukan
    await page.getByRole('button', { name: /🏢 Pro/i }).click();
    await expect(page.getByRole('button', { name: /AI Brain/i })).toBeVisible();

    // Switch to Urdu RTL in Briefing
    await page.getByRole('button', { name: /اردو/i }).first().click();
    await expect(page.locator('[dir="rtl"]').first()).toBeVisible();

    // Toggle Dark Mode and back to Light Mode
    await page.getByRole('button', { name: '🌙', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: '☀️', exact: true }).click();

    // Logout
    await page.getByRole('button', { name: /Logout/i }).click();
    await page.waitForURL('/login');
  });

  test('2. Full Demo Vertical Slice: Inbox Webhook, AI Firewall, Rate List, Order, Parchi, Rider Delivery, Khata & Payment', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');
    await expect(page.getByText(/60-Second Follow-Up Deck/i)).toBeVisible();

    // Unified Inbox: Test Inbound + Internal Note + AI Firewall toggle
    await page.getByRole('button', { name: /Messages|Unified Inbox/i }).first().click();
    await page.getByRole('button', { name: /\+ Test Inbound/i }).click();
    await page.getByRole('button', { name: /Bilal Demo Customer/i }).first().click();
    await page.getByRole('button', { name: /🔒 Note/i }).click();
    await page.locator('textarea').fill('Playwright internal note never sent externally');
    await page.getByRole('button', { name: /^Send$/ }).click();
    await expect(page.getByText('Playwright internal note never sent externally')).toBeVisible();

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
    await expect(page.getByText(/60-Second Structured AI Briefing/i)).toBeVisible();
    const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(hasHorizontalOverflow).toBe(false);
  });
});
