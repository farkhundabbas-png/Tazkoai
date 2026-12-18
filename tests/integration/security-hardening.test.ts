import { createTazkoApp } from '../../apps/api/src/main.js';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { validateSafeExternalUrlWithDns } from '@tazko/security';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const RUN_DB_TESTS = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!RUN_DB_TESTS)('TAZKO Security, Concurrency, Storage, RAG & Widget Hardening', () => {
  let app: NestFastifyApplication;
  let tokenA = '';
  let wsA = '';
  let emailA = '';
  let tokenB = '';
  let wsB = '';

  beforeAll(async () => {
    app = await createTazkoApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const suffix = Date.now();
    emailA = `sec_a_${suffix}@tazko.test`;
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Tenant A Owner',
        email: emailA,
        password: 'StrongPassword!123',
        workspaceName: `Tenant A ${suffix}`,
        businessCategory: 'RETAIL_SHOP',
      },
    });
    tokenA = regA.json().token;
    wsA = regA.json().workspace.id;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Tenant B Owner',
        email: `sec_b_${suffix}@tazko.test`,
        password: 'StrongPassword!123',
        workspaceName: `Tenant B ${suffix}`,
        businessCategory: 'ONLINE_BRAND',
      },
    });
    tokenB = regB.json().token;
    wsB = regB.json().workspace.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('blocks DNS-rebinding SSRF to private and cloud metadata IPs', async () => {
    const metaCheck = await validateSafeExternalUrlWithDns('https://evil.example.com/secret', async () => [
      { address: '169.254.169.254' },
    ]);
    expect(metaCheck.safe).toBe(false);
    expect(metaCheck.reason).toContain('blocked private/internal IP');

    const rfc1918Check = await validateSafeExternalUrlWithDns('https://intranet.example.com', async () => [
      { address: '10.0.0.5' },
    ]);
    expect(rfc1918Check.safe).toBe(false);

    const publicCheck = await validateSafeExternalUrlWithDns('https://tazko.ai', async () => [
      { address: '93.184.216.34' },
    ]);
    expect(publicCheck.safe).toBe(true);
  });

  it('enforces single-use password reset token under concurrent replay', async () => {
    const reqReset = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password-reset/request',
      payload: { email: emailA },
    });
    expect(reqReset.statusCode).toBe(201);
    const resetToken = reqReset.json().devResetToken as string;
    expect(resetToken).toBeTruthy();

    // Concurrent replay of the exact same token — exactly 1 must succeed!
    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/password-reset/confirm',
        payload: { token: resetToken, newPassword: 'NewStrongPassword!456' },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/password-reset/confirm',
        payload: { token: resetToken, newPassword: 'NewStrongPassword!789' },
      }),
    ]);

    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([201, 400]);

    // Re-login with new password to refresh tokenA (previous sessions were revoked!)
    const oldSessionCheck = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/customers`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(oldSessionCheck.statusCode).toBe(401);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: emailA, password: r1.statusCode === 201 ? 'NewStrongPassword!456' : 'NewStrongPassword!789' },
    });
    expect(loginRes.statusCode).toBe(201);
    tokenA = loginRes.json().token;
  });

  it('enforces tenant isolation on object storage and rejects malicious MIME types', async () => {
    const boundary = '----TazkoTestBoundary';
    const goodPayload = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="receipt.txt"',
      'Content-Type: text/plain',
      '',
      'Tenant A confidential receipt text',
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/storage/upload/receipts`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: goodPayload,
    });
    expect(uploadRes.statusCode).toBe(201);
    const downloadUrl = uploadRes.json().upload.url as string;

    // Tenant A can download
    const okDownload = await app.inject({
      method: 'GET',
      url: downloadUrl,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(okDownload.statusCode).toBe(200);
    expect(okDownload.body).toContain('Tenant A confidential receipt text');

    // Tenant B MUST receive 403 Forbidden
    const blockedDownload = await app.inject({
      method: 'GET',
      url: downloadUrl,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(blockedDownload.statusCode).toBe(403);

    // Malicious executable MIME type MUST be rejected with 400
    const badPayload = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="malware.exe"',
      'Content-Type: application/x-msdownload',
      '',
      'MZ-fake-binary',
      `--${boundary}--`,
      '',
    ].join('\r\n');
    const badUpload = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/storage/upload/media`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: badPayload,
    });
    expect(badUpload.statusCode).toBe(400);
  });

  it('enforces tenant isolation and AI Firewall on Hybrid RAG Knowledge Base', async () => {
    const createDoc = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/knowledge`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        title: 'Secret Return Policy',
        sourceType: 'POLICY',
        content: 'UniqueTokenZebra99: Returns accepted within 14 days with original receipt.',
      },
    });
    expect(createDoc.statusCode).toBe(201);

    // Tenant A RAG search finds the document
    const searchA = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/knowledge/search`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { query: 'UniqueTokenZebra99 returns policy' },
    });
    expect(searchA.statusCode).toBe(201);
    expect(searchA.json().results.length).toBeGreaterThan(0);

    // Tenant B RAG search MUST NOT see Tenant A's document
    const searchB = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsB}/ai/knowledge/search`,
      headers: { authorization: `Bearer ${tokenB}` },
      payload: { query: 'UniqueTokenZebra99 returns policy' },
    });
    expect(searchB.statusCode).toBe(201);
    expect(searchB.json().results).toHaveLength(0);

    // Workspace AI Firewall disables RAG search with 403
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsA}`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { aiEnabled: false },
    });
    const blockedRag = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/knowledge/search`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { query: 'UniqueTokenZebra99' },
    });
    expect(blockedRag.statusCode).toBe(403);

    // Re-enable workspace AI
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsA}`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { aiEnabled: true },
    });
  });

  it('prevents non-super-admin role escalation to Platform Admin portal', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('maintains exact Khata ledger consistency under concurrent transactions & concurrent rider delivery', async () => {
    const custRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/customers`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { name: 'Concurrent Khata Customer', phone: '+92 300 0000888' },
    });
    const custId = custRes.json().customer.id as string;

    // Fire 5 simultaneous +100 CREDIT_SALE and 2 simultaneous -40 PAYMENT_COLLECTION => exact expected balance = 420.00!
    const ops = [
      ...Array.from({ length: 5 }, (_, i) =>
        app.inject({
          method: 'POST',
          url: `/api/v1/workspaces/${wsA}/khata/transactions`,
          headers: { authorization: `Bearer ${tokenA}` },
          payload: { customerId: custId, type: 'CREDIT_SALE', amount: 100, note: `Sale ${i}` },
        }),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        app.inject({
          method: 'POST',
          url: `/api/v1/workspaces/${wsA}/khata/transactions`,
          headers: { authorization: `Bearer ${tokenA}` },
          payload: { customerId: custId, type: 'PAYMENT_COLLECTION', amount: 40, note: `Pay ${i}` },
        }),
      ),
    ];
    const results = await Promise.all(ops);
    expect(results.every((r) => r.statusCode === 201)).toBe(true);

    const khataRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/khata`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const updatedCust = khataRes.json().customers.find((c: { id: string }) => c.id === custId);
    expect(Number(updatedCust.khataBalance)).toBe(420);

    // Now test concurrent Rider Portal delivery completion: 3 simultaneous posts -> Khata must increase EXACTLY ONCE (+200 => 620)
    const orderRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/orders`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        customerId: custId,
        items: [{ name: 'Rice Bag', unit: 'bag', quantity: 1, unitPrice: 500 }],
        confirmImmediately: true,
      },
    });
    const orderId = orderRes.json().order.id as string;
    const assignRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/orders/${orderId}/assign-rider`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {},
    });
    const riderToken = assignRes.json().riderToken as string;

    const [d1, d2, d3] = await Promise.all([
      app.inject({ method: 'POST', url: `/api/v1/rider/${riderToken}/complete`, payload: { paymentMode: 'PARTIAL_CASH_UDHAAR', cashCollected: 300 } }),
      app.inject({ method: 'POST', url: `/api/v1/rider/${riderToken}/complete`, payload: { paymentMode: 'PARTIAL_CASH_UDHAAR', cashCollected: 300 } }),
      app.inject({ method: 'POST', url: `/api/v1/rider/${riderToken}/complete`, payload: { paymentMode: 'PARTIAL_CASH_UDHAAR', cashCollected: 300 } }),
    ]);

    const nonReplays = [d1, d2, d3].filter((r) => r.json().idempotentReplay === false);
    expect(nonReplays).toHaveLength(1);

    const khataAfter = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/khata`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const finalCust = khataAfter.json().customers.find((c: { id: string }) => c.id === custId);
    expect(Number(finalCust.khataBalance)).toBe(620);
  });

  it('delivers live Website Chat widget messages without ever leaking internal team notes', async () => {
    const visitorId = `vis_sec_${Date.now()}`;
    const postRes = await app.inject({
      method: 'POST',
      url: `/api/v1/widget/${wsA}/messages`,
      payload: { visitorId, name: 'Public Visitor', body: 'Hello from website!' },
    });
    expect(postRes.statusCode).toBe(201);

    const convsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/conversations`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const conv = convsRes.json().conversations.find((c: { customer: { name: string } }) => c.customer.name === 'Public Visitor');
    expect(conv).toBeTruthy();

    // Agent writes a private internal note AND a public reply
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/conversations/${conv.id}/messages`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { body: 'SECRET INTERNAL NOTE DO NOT SHOW VISITOR', direction: 'NOTE' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/conversations/${conv.id}/messages`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { body: 'Welcome! How can we help?', direction: 'OUTBOUND' },
    });

    const threadRes = await app.inject({
      method: 'GET',
      url: `/api/v1/widget/${wsA}/thread/${visitorId}`,
    });
    expect(threadRes.statusCode).toBe(200);
    const texts = (threadRes.json().messages as Array<{ body: string }>).map((m) => m.body);
    expect(texts).toContain('Hello from website!');
    expect(texts).toContain('Welcome! How can we help?');
    expect(texts.join(' ')).not.toContain('SECRET INTERNAL NOTE');
  });

  it('enforces SaaS entitlements, blocks ambiguous slash-command recipients, and verifies notifications, setup checklist & capability suite', async () => {
    // 1. Ambiguous slash recipient protection
    await app.inject({ method: 'POST', url: `/api/v1/workspaces/${wsA}/customers`, headers: { authorization: `Bearer ${tokenA}` }, payload: { name: 'Ali Khan' } });
    await app.inject({ method: 'POST', url: `/api/v1/workspaces/${wsA}/customers`, headers: { authorization: `Bearer ${tokenA}` }, payload: { name: 'Ali Raza' } });

    const ambigRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/slash-command`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { input: '/whatsapp Ali Your parcel is ready', dryRun: true },
    });
    expect(ambigRes.statusCode).toBe(400);
    expect(ambigRes.json().message).toContain('Ambiguous recipient');

    // 2. SaaS FREE_DUKAN entitlement cap on AI rules (max 3 rules -> 4th must return 403)
    for (let i = 1; i <= 3; i++) {
      const r = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsA}/ai/rules`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { name: `Rule ${i}`, plainTextRule: `Policy number ${i} for store` },
      });
      expect(r.statusCode).toBe(201);
    }
    const fourthRule = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/rules`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { name: 'Rule 4 Over Limit', plainTextRule: 'Should be blocked by FREE_DUKAN entitlement' },
    });
    expect(fourthRule.statusCode).toBe(403);

    // 3. Real DB Notification Center & Mark All Read
    const notifRes = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/notifications`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(notifRes.statusCode).toBe(200);
    expect(notifRes.json().notifications.length).toBeGreaterThan(0);
    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/notifications/read-all`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const afterRead = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/notifications?unreadOnly=true`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(afterRead.json().unreadCount).toBe(0);

    // 4. Real DB-computed 10-step Setup Checklist & Channel Diagnostics & AI Capability Suite
    const checklist = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/setup-checklist`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(checklist.statusCode).toBe(200);
    expect(checklist.json().totalCount).toBe(10);
    expect(checklist.json().completedCount).toBeGreaterThanOrEqual(5);

    const diag = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/channels/WEBCHAT/test`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(diag.statusCode).toBe(201);
    expect(diag.json().liveProbe.ok).toBe(true);

    const caps = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/test-capabilities`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { provider: 'gemini', lightModel: 'gemini-2.5-flash-lite' },
    });
    expect(caps.statusCode).toBe(201);
    expect(caps.json().results.text.status).toBe('NOT_CONFIGURED');

    // 5. OAuth CSRF forged state rejection
    const forgedOauth = await app.inject({
      method: 'GET',
      url: '/api/v1/oauth/gmail/callback?state=forged_state_token&code=abc123',
    });
    expect(forgedOauth.statusCode).toBe(401);

    // 6. Verify RAG retrievalBackend reports truthful backend
    const ragCheck = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/knowledge/search`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { query: 'UniqueTokenZebra99 returns policy' },
    });
    expect(ragCheck.statusCode).toBe(201);
    expect(['pgvector_native', 'json_semantic_hybrid', 'deterministic_keyword_fallback']).toContain(ragCheck.json().retrievalBackend);
    expect(ragCheck.json().results.length).toBeGreaterThan(0);

    // 7. Persistent AI Health isolation, config invalidation (STALE), embedding migration & AI Firewall
    const healthA = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/ai/health`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(healthA.statusCode).toBe(200);
    expect(healthA.json().overallStatus).toBe('AI_NOT_CONFIGURED');
    expect(healthA.json().capabilities).toHaveLength(8);

    // Tenant B MUST be rejected from reading Tenant A's AI health (403)
    const crossTenantHealth = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/ai/health`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(crossTenantHealth.statusCode).toBe(403);

    // Changing embedding model preserves KB docs and flags them REINDEX_REQUIRED; dry-run estimates & confirm reindexes
    const patchEmbed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsA}`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { aiEmbeddingModel: 'gemini-embedding-2', aiEmbeddingDims: 768 },
    });
    expect(patchEmbed.statusCode).toBe(200);
    expect(patchEmbed.json().embeddingReindexRequired).toBe(true);

    const kbBefore = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/ai/knowledge`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(kbBefore.json().summary.awaitingReindexCount).toBeGreaterThan(0);

    const dryReindex = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/knowledge/reindex-all`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { dryRun: true, confirm: false },
    });
    expect(dryReindex.statusCode).toBe(201);
    expect(dryReindex.json().dryRun).toBe(true);
    expect(dryReindex.json().docCount).toBeGreaterThan(0);

    const execReindex = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/knowledge/reindex-all`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { dryRun: false, confirm: true },
    });
    expect(execReindex.statusCode).toBe(201);
    expect(execReindex.json().succeeded).toBeGreaterThan(0);

    // Disabling AI immediately flips persistent health to AI_DISABLED & blocks test-capabilities with 403
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsA}`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { aiEnabled: false },
    });
    const disabledHealth = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/ai/health`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(disabledHealth.json().overallStatus).toBe('AI_DISABLED');

    const blockedTest = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/ai/test-capabilities`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {},
    });
    expect(blockedTest.statusCode).toBe(403);

    // Re-enable AI
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsA}`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { aiEnabled: true },
    });

    // 8. Multi-Provider Saved Profiles (Azure OpenAI alongside Gemini without overwriting) + Tenant Isolation
    const saveAzure = await app.inject({
      method: 'PUT',
      url: `/api/v1/workspaces/${wsA}/ai/profiles/azure_openai`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        endpoint: 'https://tazko-test-resource.openai.azure.com',
        region: 'eastus2',
        apiVersion: '2024-10-21',
        authMethod: 'API_KEY',
        lightModel: 'gpt-4o-mini-deploy',
        heavyModel: 'gpt-4o-deploy',
        ttsModel: 'tts-1-deploy',
        realtimeModel: 'gpt-realtime-deploy',
        setAsPrimary: false,
      },
    });
    expect(saveAzure.statusCode).toBe(200);
    expect(saveAzure.json().profile.provider).toBe('azure_openai');
    expect(saveAzure.json().profile.isPrimary).toBe(false);

    const listProfiles = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/ai/profiles`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(listProfiles.statusCode).toBe(200);
    expect(listProfiles.json().primaryProvider).toBe('gemini');
    expect(listProfiles.json().profiles.some((p: { provider: string }) => p.provider === 'azure_openai')).toBe(true);

    // Cross-tenant profile access rejected with 403
    const crossProfiles = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/ai/profiles`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(crossProfiles.statusCode).toBe(403);

    // 9. Voice Assistant Full-Platform Business Tool Registry (35+ tools) + Safe Confirmation Flow + Ambiguity Protection
    const voiceCaps = await app.inject({
      method: 'GET',
      url: `/api/v1/workspaces/${wsA}/voice/capabilities`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(voiceCaps.statusCode).toBe(200);
    expect(voiceCaps.json().availableTools.length).toBeGreaterThanOrEqual(35);

    // Ambiguous "Ali" (Ali Khan + Ali Raza exist) MUST fail cleanly without proposing wrong recipient!
    const ambigTool = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/voice/tools/execute`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { toolName: 'prepare_whatsapp_message', arguments: { customerQuery: 'Ali', message: 'Order ready' } },
    });
    expect(ambigTool.statusCode).toBe(201);
    expect(ambigTool.json().result.ok).toBe(false);
    expect(ambigTool.json().result.error).toContain('Ambiguous customer');

    // Legacy messaging bypass via /voice/actions/:id/confirm MUST be blocked (403) so outbound messages only use canonical Action Queue / scoped approval!
    const exactWaTool = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/voice/tools/execute`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { toolName: 'prepare_whatsapp_message', arguments: { customerQuery: 'Ali Khan', message: 'Your order is ready' } },
    });
    expect(exactWaTool.statusCode).toBe(201);
    const waActionId = exactWaTool.json().result.proposedAction.id as string;
    const legacyBypass = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/voice/actions/${waActionId}/confirm`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(legacyBypass.statusCode).toBe(403);

    // Non-messaging proposal (`create_follow_up_reminder`): cross-tenant confirm blocked (403); owner confirm executes idempotently!
    const exactTool = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/voice/tools/execute`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { toolName: 'create_follow_up_reminder', arguments: { customerQuery: 'Ali Khan', summary: 'Follow up on quotation tomorrow' } },
    });
    expect(exactTool.statusCode).toBe(201);
    expect(exactTool.json().result.ok).toBe(true);
    const actionId = exactTool.json().result.proposedAction.id as string;
    expect(exactTool.json().result.proposedAction.status).toBe('PENDING_CONFIRMATION');

    const crossConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/voice/actions/${actionId}/confirm`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(crossConfirm.statusCode).toBe(403);

    const ownerConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/voice/actions/${actionId}/confirm`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(ownerConfirm.statusCode).toBe(201);
    expect(ownerConfirm.json().action.status).toBe('EXECUTED');
    expect(ownerConfirm.json().idempotentReplay).toBe(false);

    const replayConfirm = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsA}/voice/actions/${actionId}/confirm`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(replayConfirm.json().idempotentReplay).toBe(true);
  });
});
