import { expect, test, type Page } from '@playwright/test';

function makeSyntheticThreads(total: number, offset: number, limit: number) {
  const end = Math.min(total, offset + limit);
  const threads = [];
  for (let i = offset; i < end; i++) {
    const idx = i + 1;
    threads.push({
      id: `synth-thread-${total}-${idx}`,
      accountId: 'synth-acc-1',
      account: {
        id: 'synth-acc-1',
        provider: 'GMAIL',
        displayName: 'Primary Gmail',
        emailAddress: 'owner@example.com',
        ownershipScope: 'PRIVATE_USER',
      },
      subject:
        idx === 1
          ? 'Quarterly Board Packet & Super Long Subject Line That Must Truncate Cleanly Without Wrapping Or Expanding Row Height'
          : `Inbox Thread #${idx} — Automated Layout Verification Dataset (${total.toLocaleString()} msgs)`,
      snippet: `Preview snippet for message #${idx} with realistic text that should stay strictly single-line truncated with ellipsis across all densities and zoom levels.`,
      unreadCount: idx % 3 === 0 ? 1 : 0,
      messageCount: idx % 5 === 0 ? 4 : 1,
      priority: idx % 7 === 0 ? 'IMPORTANT' : 'ROUTINE',
      priorityReason: idx % 7 === 0 ? 'Key stakeholder message' : null,
      needsReply: idx % 4 === 0,
      projectTag: null,
      incrementalSummary: null,
      openQuestions: [],
      deadlines: [],
      lastMessageAt: new Date(Date.now() - idx * 600_000).toISOString(),
      latestMessage: {
        id: `synth-msg-${total}-${idx}`,
        fromEmail: `sender${idx}@enterprise-partner.example`,
        fromName: `Partner Contact ${idx} With A Very Long Display Name`,
        direction: 'INBOUND',
        latestVisibleText: `Hello from message ${idx}`,
        attachmentCount: idx % 6 === 0 ? 1 : 0,
      },
    });
  }
  return threads;
}

function makeLongWideThreadDetail(threadId: string) {
  const longParagraphs = Array.from(
    { length: 45 },
    (_, i) =>
      `Paragraph ${i + 1}: This is a very long email message body designed to verify independent reading-pane scrolling while keeping the subject header sticky and the application shell locked inside 100dvh. UnbrokenToken_${'X'.repeat(160)}`,
  ).join('\n\n');

  const wideHtml = `
    <div style="width:2400px;background:#fef2f2;padding:20px;">
      <table width="2400" border="1" style="width:2400px;">
        <tr>
          <td style="width:1200px;">Wide column A with unbroken URL https://example.com/${'segment/'.repeat(40)}</td>
          <td style="width:1200px;">Wide column B with huge image <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='2200' height='300'%3E%3Crect width='2200' height='300' fill='%234f46e5'/%3E%3C/svg%3E" width="2200" height="300" /></td>
        </tr>
      </table>
      ${Array.from({ length: 30 }, (_, i) => `<p>HTML body section ${i + 1} verifying constrained iframe scrolling without breaking parent layout.</p>`).join('')}
    </div>
  `;

  return {
    thread: {
      id: threadId,
      subject: 'Long & Wide HTML Email Layout Isolation Regression Thread',
      account: {
        id: 'synth-acc-1',
        provider: 'GMAIL',
        displayName: 'Primary Gmail',
        emailAddress: 'owner@example.com',
        signaturePreview: 'Best regards, Owner',
      },
      priority: 'IMPORTANT',
      priorityReason: 'Layout verification',
      needsReply: true,
      intelligence: {
        originalRequest: 'Verify constrained scrolling on long HTML emails.',
        latestRequest: 'Confirm zero document overflow.',
        incrementalSummary: 'Long thread summary.',
        openQuestions: ['Does the reading pane scroll independently?'],
        deadlines: ['Today 18:00'],
      },
      messages: [
        {
          id: `detail-msg-${threadId}`,
          direction: 'INBOUND',
          fromEmail: 'newsletter@wide-markup.example',
          fromName: 'Wide HTML Marketing Sender',
          toRecipients: ['owner@example.com'],
          ccRecipients: ['ops@example.com'],
          subject: 'Long & Wide HTML Email Layout Isolation Regression Thread',
          bodyPlain: longParagraphs,
          latestVisibleText: longParagraphs,
          bodyHtmlSanitized: wideHtml,
          hasQuotedContent: false,
          receivedAt: new Date().toISOString(),
          attachments: [
            {
              id: 'att-1',
              filename: 'very-long-quarterly-financial-statement-appendix-2026-final-v3.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 245000,
              summary: 'Quarterly appendix',
              hasExtractedText: true,
            },
          ],
        },
      ],
    },
  };
}

async function interceptMailDataset(page: Page, totalMessages: number, initialPageSize = 40) {
  await page.route('**/api/v1/workspaces/*/email/accounts', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        accounts: [
          {
            id: 'synth-acc-1',
            provider: 'GMAIL',
            displayName: 'Primary Gmail',
            emailAddress: 'owner@example.com',
            ownershipScope: 'PRIVATE_USER',
            isPrivate: true,
            status: 'CONNECTED',
            syncStatus: 'IDLE',
            syncRange: '30d',
            backfillStatus: 'COMPLETED',
            backfillSyncedCount: totalMessages,
            backfillTotalEst: totalMessages,
            messageCount: totalMessages,
            canSend: true,
            aiProcessingAllowed: true,
            defaultLanguage: 'en',
            defaultTone: 'PROFESSIONAL',
            lastSyncedAt: new Date(Date.now() - 120_000).toISOString(),
            lastError: null,
            signature: {
              name: 'Owner',
              title: null,
              company: null,
              contact: null,
              website: null,
              text: null,
              preview: 'Owner',
            },
          },
        ],
      }),
    });
  });

  await page.route('**/api/v1/workspaces/*/email/threads?*', async (route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const requestedLimit = Number(url.searchParams.get('limit') ?? String(initialPageSize));
    const effectiveLimit = offset === 0 ? Math.max(requestedLimit, initialPageSize) : requestedLimit;
    const threads = makeSyntheticThreads(totalMessages, offset, effectiveLimit);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        threads,
        total: totalMessages,
        hasMore: offset + threads.length < totalMessages,
        nextOffset: offset + threads.length,
        folderCounts: {
          inbox: totalMessages,
          sent: 12,
          drafts: 3,
          archive: 24,
          spam: 2,
          trash: 5,
          all: totalMessages + 46,
          important: Math.min(totalMessages, 85),
          unread: Math.floor(totalMessages / 3),
          noise: 14,
        },
      }),
    });
  });

  await page.route('**/api/v1/workspaces/*/email/threads/*', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const parts = route.request().url().split('/');
    const threadId = parts[parts.length - 1]?.split('?')[0] ?? 'synth-thread-1';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(makeLongWideThreadDetail(threadId)),
    });
  });
}

async function assertNoViewportOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    docScrollH: document.documentElement.scrollHeight,
    innerH: window.innerHeight,
    docScrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    scrollY: window.scrollY,
    scrollX: window.scrollX,
  }));
  expect(
    metrics.docScrollH,
    `[${contextLabel}] vertical document overflow: scrollHeight=${metrics.docScrollH} > innerHeight=${metrics.innerH}`,
  ).toBeLessThanOrEqual(metrics.innerH + 2);
  expect(
    metrics.docScrollW,
    `[${contextLabel}] horizontal document overflow: scrollWidth=${metrics.docScrollW} > innerWidth=${metrics.innerW}`,
  ).toBeLessThanOrEqual(metrics.innerW + 2);
  expect(metrics.scrollY, `[${contextLabel}] page scrollY should remain 0`).toBe(0);
}

async function loginAsOwner(page: Page) {
  await page.goto('/login');
  await page.getByRole('button', { name: /Owner \[DEMO\]/i }).click();
  await page.waitForURL('/');
  await expect(page.getByTestId('three-mode-switcher')).toBeVisible({ timeout: 15000 });
}

test.describe('Smart Inbox Viewport-Constrained Layout Architecture Regression Suite', () => {
  test('1. Personal Mail Smart Inbox: 20, 917 & 10,000 messages, virtualization, density, sync popover, long HTML reader & resizers', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginAsOwner(page);

    // Test 20, 917, and 10,000 messages sequentially
    for (const dataset of [
      { total: 20, initialPage: 20 },
      { total: 917, initialPage: 60 },
      { total: 10000, initialPage: 500 }, // Load 500 items into list to prove DOM virtualization (< 60 mounted nodes)
    ]) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await interceptMailDataset(page, dataset.total, dataset.initialPage);
      await page.goto('/');
      await expect(page.getByTestId('three-mode-switcher')).toBeVisible({ timeout: 15000 });

      await page.getByTestId('mode-switch-mail').click();
      await expect(page.getByTestId('mail-primary-nav')).toBeVisible({ timeout: 15000 });
      await page.getByTestId('mail-primary-nav-item').nth(1).click();
      await expect(page.getByTestId('mail-smart-inbox-workspace')).toBeVisible({ timeout: 15000 });
      await expect(page.getByTestId('inbox-list-total-count')).toContainText(dataset.total.toLocaleString(), {
        timeout: 10000,
      });

      await assertNoViewportOverflow(page, `Personal Mail ${dataset.total} msgs @ 1440x900`);

      // Verify DOM virtualization on large loaded dataset (500 loaded rows out of 10,000 total -> < 60 DOM nodes mounted!)
      if (dataset.total === 10000) {
        const renderedRows = await page.locator('[data-testid^="inbox-thread-row-"]').count();
        expect(renderedRows).toBeGreaterThan(5);
        expect(renderedRows).toBeLessThan(60);

        // Verify compact row height (~66px) and Comfortable density toggle (~78px)
        const compactBox = await page.locator('[data-testid^="inbox-thread-row-"]').first().boundingBox();
        expect(compactBox?.height ?? 0).toBeGreaterThanOrEqual(60);
        expect(compactBox?.height ?? 0).toBeLessThanOrEqual(72);

        await page.getByTestId('inbox-density-toggle').click();
        const comfortableBox = await page.locator('[data-testid^="inbox-thread-row-"]').first().boundingBox();
        expect(comfortableBox?.height ?? 0).toBeGreaterThanOrEqual(72);
        expect(comfortableBox?.height ?? 0).toBeLessThanOrEqual(84);
        await page.getByTestId('inbox-density-toggle').click(); // back to compact

        // Verify compact Sync Popover is hidden by default & opens without growing shell height
        await expect(page.getByTestId('inbox-sync-popover')).toHaveCount(0);
        await page.getByTestId('inbox-sync-popover-btn').click();
        await expect(page.getByTestId('inbox-sync-popover')).toBeVisible();
        await expect(page.getByTestId('inbox-sync-range-select')).toBeVisible();
        await expect(page.getByTestId('inbox-backfill-btn')).toBeVisible();
        await assertNoViewportOverflow(page, 'Sync popover open');
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('inbox-sync-popover')).toHaveCount(0);

        // Independent scrolling in thread list + pagination preservation
        const listScroll = page.getByTestId('inbox-list-scroll');
        await listScroll.evaluate((el) => {
          el.scrollTop = 900;
        });
        await page.waitForTimeout(150);
        const listScrollTop = await listScroll.evaluate((el) => el.scrollTop);
        expect(listScrollTop).toBeGreaterThan(500);
        await assertNoViewportOverflow(page, 'After scrolling thread list');

        // Open first visible thread -> render long body + wide 2400px HTML table -> scroll reader independently
        await page.locator('[data-testid^="inbox-thread-row-"]').first().click();
        await expect(page.getByTestId('inbox-reader-header')).toBeVisible({ timeout: 10000 });
        const readerHeaderBefore = await page.getByTestId('inbox-reader-header').boundingBox();
        const readerScroll = page.getByTestId('inbox-reader-scroll');
        await readerScroll.evaluate((el) => {
          el.scrollTop = 700;
        });
        await page.waitForTimeout(100);
        expect(await readerScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(400);
        const readerHeaderAfter = await page.getByTestId('inbox-reader-header').boundingBox();
        expect(Math.abs((readerHeaderAfter?.y ?? 0) - (readerHeaderBefore?.y ?? 0))).toBeLessThanOrEqual(2);

        // Toggle constrained HTML view with 2400px wide table + 2200px image
        await page.getByTestId('reader-toggle-html-btn').click();
        await page.waitForTimeout(150);
        await assertNoViewportOverflow(page, 'Long wide HTML email rendered');

        // Resizable desktop panel width verification
        const listBefore = await page.getByTestId('inbox-panel-list').boundingBox();
        const resizerBox = await page.getByTestId('inbox-resizer-middle').boundingBox();
        expect(listBefore).toBeTruthy();
        expect(resizerBox).toBeTruthy();
        await page.mouse.move(resizerBox!.x + resizerBox!.width / 2, resizerBox!.y + 100);
        await page.mouse.down();
        await page.mouse.move(resizerBox!.x + 60, resizerBox!.y + 100, { steps: 5 });
        await page.mouse.up();
        const listAfter = await page.getByTestId('inbox-panel-list').boundingBox();
        expect((listAfter?.width ?? 0) - (listBefore?.width ?? 0)).toBeGreaterThan(25);
        await assertNoViewportOverflow(page, 'After desktop panel resize');
      }

      // Switch to Talk briefly to reset Smart Inbox query cleanly before next dataset
      await page.getByTestId('mail-primary-nav-item').nth(0).click();
    }

    expect(pageErrors).toEqual([]);
  });

  test('2. Multi-viewport (1920x1080, 1440x900, 1366x768, 1024x768, 390x844), browser zoom (80%-150%), Mobile nav & Business Pro Dark Mode', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await interceptMailDataset(page, 917, 60);
    await loginAsOwner(page);

    // Open Personal Mail Smart Inbox with 917 messages
    await page.getByTestId('mode-switch-mail').click();
    await expect(page.getByTestId('mail-primary-nav')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('mail-primary-nav-item').nth(1).click();
    await expect(page.getByTestId('mail-smart-inbox-workspace')).toBeVisible({ timeout: 15000 });
    await page.locator('[data-testid^="inbox-thread-row-"]').first().click();
    await expect(page.getByTestId('inbox-reader-header')).toBeVisible({ timeout: 10000 });

    // Verify all 4 desktop viewports
    for (const vp of [
      { width: 1920, height: 1080 },
      { width: 1440, height: 900 },
      { width: 1366, height: 768 },
      { width: 1024, height: 768 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      await assertNoViewportOverflow(page, `Personal Mail ${vp.width}x${vp.height}`);
      await expect(page.getByTestId('inbox-panel-folders')).toBeVisible();
      await expect(page.getByTestId('inbox-panel-list')).toBeVisible();
      await expect(page.getByTestId('inbox-panel-reader')).toBeVisible();
    }

    // Verify browser zoom equivalents (80%, 100%, 125%, 150% on 1440x900 display)
    for (const zoomCase of [
      { label: '80% zoom', width: 1800, height: 1125 },
      { label: '100% zoom', width: 1440, height: 900 },
      { label: '125% zoom', width: 1152, height: 720 },
      { label: '150% zoom', width: 960, height: 600 },
    ]) {
      await page.setViewportSize({ width: zoomCase.width, height: zoomCase.height });
      await page.waitForTimeout(150);
      await assertNoViewportOverflow(page, `Personal Mail ${zoomCase.label}`);
    }

    // Verify Mobile 390x844 responsive 3-step navigation: Folders <-> List <-> Detail
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await assertNoViewportOverflow(page, 'Mobile 390x844 initial');
    await expect(page.getByTestId('mail-mobile-bottom-nav')).toBeVisible();

    // If detail is visible from desktop click, navigate back to list first
    if (await page.getByTestId('inbox-mobile-back-btn').isVisible()) {
      await page.getByTestId('inbox-mobile-back-btn').click();
    }
    await expect(page.getByTestId('inbox-panel-list')).toBeVisible();
    await assertNoViewportOverflow(page, 'Mobile 390x844 list');

    await page.getByTestId('inbox-mobile-folders-btn').click();
    await expect(page.getByTestId('inbox-panel-folders')).toBeVisible();
    await assertNoViewportOverflow(page, 'Mobile 390x844 folders');

    await page.getByTestId('inbox-folder-inbox').click();
    await expect(page.getByTestId('inbox-panel-list')).toBeVisible();
    await page.locator('[data-testid^="inbox-thread-row-"]').first().click();
    await expect(page.getByTestId('inbox-panel-reader')).toBeVisible();
    await assertNoViewportOverflow(page, 'Mobile 390x844 detail');

    // Verify Business Pro Smart Inbox in Light & Dark themes
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId('mode-switch-pro').click();
    await expect(page.getByTestId('pro-primary-nav')).toBeVisible({ timeout: 15000 });
    await page.getByTestId('pro-nav-email').click();
    await expect(page.getByTestId('pro-smart-inbox-workspace')).toBeVisible({ timeout: 15000 });
    await assertNoViewportOverflow(page, 'Business Pro Smart Inbox Light 1440x900');

    // Dark theme check
    await page.getByRole('button', { name: /Toggle light or dark theme/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('[data-testid^="inbox-thread-row-"]').first().click();
    await expect(page.getByTestId('inbox-reader-header')).toBeVisible({ timeout: 10000 });
    await assertNoViewportOverflow(page, 'Business Pro Smart Inbox Dark 1440x900');
    await page.getByRole('button', { name: /Toggle light or dark theme/i }).click(); // restore light

    // Restore Dukan mode cleanly
    await page.getByTestId('mode-switch-dukan').click();
    expect(pageErrors).toEqual([]);
  });
});
