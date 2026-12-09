import { expect, test } from '@playwright/test';

test.describe('TAZKO Production E2E Acceptance', () => {
  test('logs into seeded demo workspace, toggles Pro/Dukan mode, opens Unified Inbox, Orders & Khata', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText('TAZKO')).toBeVisible();

    await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
    await page.waitForURL('/');
    await expect(page.getByText(/60-Second Structured AI Briefing/i)).toBeVisible();

    // Switch Pro <-> Dukan without error
    await page.getByRole('button', { name: /Pro/i }).first().click();
    await page.getByRole('button', { name: /Dukan/i }).first().click();

    // Navigate through core production screens
    await page.getByRole('button', { name: /Messages|Unified Inbox/i }).click();
    await expect(page.getByPlaceholder(/Search contacts/i)).toBeVisible();

    await page.getByRole('button', { name: /Orders/i }).click();
    await expect(page.getByText(/Orders & Deterministic Auto-Bill/i)).toBeVisible();

    await page.getByRole('button', { name: /Udhaar Khata/i }).click();
    await expect(page.getByText(/Udhaar Khata & Polite AI Wasooli/i)).toBeVisible();
  });

  test('renders cleanly on mobile viewport (390x844)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/login');
    await expect(page.getByRole('button', { name: /Sign In to TAZKO/i })).toBeVisible();
  });
});
