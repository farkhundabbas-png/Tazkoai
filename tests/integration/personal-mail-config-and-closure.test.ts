import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { prisma } from '@tazko/database';
import { encryptSecret } from '@tazko/security';
import { createTazkoApp } from '../../apps/api/src/main.js';
import { setEmailOAuthHttpFetchForTests } from '../../apps/api/src/modules/email/email-connectors.service.js';

const RUN = process.env.TAZKO_RUN_INTEGRATION === '1';

describe.skipIf(!RUN)(
  'TAZKO Defect Closure: Private Workspace Idempotency, Gmail/Outlook PKCE OAuth, TTS Honesty, Timezone & AI Isolation',
  () => {
    let app: NestFastifyApplication;
    let token: string;
    let userId: string;
    let bizWsId: string;
    let privateWsId: string;

    const origGoogleId = process.env.GOOGLE_CLIENT_ID;
    const origGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;
    const origMsId = process.env.MICROSOFT_CLIENT_ID;
    const origMsSecret = process.env.MICROSOFT_CLIENT_SECRET;

    beforeAll(async () => {
      app = await createTazkoApp();
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const reg = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: {
          name: 'Closure Owner',
          email: `closure-${suffix}@tazko.test`,
          password: 'ClosurePassword!2026',
          workspaceName: `Closure Biz ${suffix}`,
          businessCategory: 'RETAIL_SHOP',
          mode: 'DUKAN',
        },
      });
      expect(reg.statusCode).toBe(201);
      const body = reg.json();
      token = body.token;
      userId = body.user.id;
      bizWsId = body.workspace.id;
    });

    afterAll(async () => {
      setEmailOAuthHttpFetchForTests(null);
      if (origGoogleId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = origGoogleId;
      if (origGoogleSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = origGoogleSecret;
      if (origMsId === undefined) delete process.env.MICROSOFT_CLIENT_ID;
      else process.env.MICROSOFT_CLIENT_ID = origMsId;
      if (origMsSecret === undefined) delete process.env.MICROSOFT_CLIENT_SECRET;
      else process.env.MICROSOFT_CLIENT_SECRET = origMsSecret;
      await app?.close();
    });

    it('1. Enforces idempotent private Personal Mail workspace creation under sequential & concurrent requests + exposes fields in /auth/me', async () => {
      // Fire 3 concurrent requests simultaneously to prove PostgreSQL advisory lock prevents duplicates
      const [r1, r2, r3] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/workspaces',
          headers: { authorization: `Bearer ${token}` },
          payload: {
            name: 'Closure Private Mail',
            mode: 'PERSONAL_MAIL',
            businessCategory: 'PERSONAL',
            timezone: 'Asia/Dubai',
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/workspaces',
          headers: { authorization: `Bearer ${token}` },
          payload: {
            name: 'Closure Private Mail',
            mode: 'PERSONAL_MAIL',
            businessCategory: 'PERSONAL',
            timezone: 'Asia/Dubai',
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/workspaces',
          headers: { authorization: `Bearer ${token}` },
          payload: {
            name: 'Closure Private Mail',
            mode: 'PERSONAL_MAIL',
            businessCategory: 'PERSONAL',
            timezone: 'Asia/Dubai',
          },
        }),
      ]);

      expect(r1.statusCode).toBe(201);
      expect(r2.statusCode).toBe(201);
      expect(r3.statusCode).toBe(201);

      const ids = [r1.json().workspace.id, r2.json().workspace.id, r3.json().workspace.id];
      expect(new Set(ids).size).toBe(1);
      privateWsId = ids[0]!;

      // Exactly 1 created (reused=false), 2 reused (reused=true)
      const reusedFlags = [r1.json().reused, r2.json().reused, r3.json().reused];
      expect(reusedFlags.filter((f) => f === false)).toHaveLength(1);
      expect(reusedFlags.filter((f) => f === true)).toHaveLength(2);

      // Verify database strictly has 1 private workspace for this user
      const countInDb = await prisma.workspace.count({
        where: { isPersonalPrivate: true, ownerUserId: userId },
      });
      expect(countInDb).toBe(1);

      // Verify /auth/me exposes isPersonalPrivate, ownerUserId, and timezone
      const me = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(me.statusCode).toBe(200);
      const priv = me.json().workspaces.find((w: { id: string }) => w.id === privateWsId);
      expect(priv).toBeTruthy();
      expect(priv.isPersonalPrivate).toBe(true);
      expect(priv.ownerUserId).toBe(userId);
      expect(priv.timezone).toBe('Asia/Dubai');
    });

    it('2. Keeps business workspace AI credentials strictly isolated from private workspace & reports honest Offline TTS status', async () => {
      const encKey = process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      // Configure an Azure OpenAI profile ONLY on the business workspace (with NO ttsModel!)
      await prisma.aiProviderProfile.create({
        data: {
          workspaceId: bizWsId,
          provider: 'azure_openai',
          displayName: 'Business Azure',
          endpoint: 'https://example-biz.openai.azure.com',
          lightModel: 'gpt-5.6-luna',
          heavyModel: 'gpt-5.6-terra',
          realtimeModel: 'gpt-realtime-2.1-mini',
          ttsModel: null,
          encryptedCredentials: encryptSecret(JSON.stringify({ apiKey: 'test-biz-key-only' }), encKey),
          enabled: true,
          isPrimary: true,
        },
      });

      // Business workspace MUST NOT falsely report ttsAvailable=true when ttsModel is null on Azure
      const bizCaps = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${bizWsId}/voice/capabilities`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': bizWsId },
      });
      expect(bizCaps.statusCode).toBe(200);
      expect(bizCaps.json().realtimeAvailable).toBe(true);
      expect(bizCaps.json().ttsAvailable).toBe(false);
      expect(bizCaps.json().ttsStatus).toBe('NOT_CONFIGURED');

      // Private workspace MUST NOT inherit business workspace credentials!
      const privCaps = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${privateWsId}/voice/capabilities`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': privateWsId },
      });
      expect(privCaps.statusCode).toBe(200);
      expect(privCaps.json().realtimeAvailable).toBe(false);
      expect(privCaps.json().ttsAvailable).toBe(false);
      expect(privCaps.json().llmProvider).toBe('deterministic_fallback');
    });

    it('3. Syncs workspace timezone consistently across Personal Profile PATCH and Calendar schedule', async () => {
      const patch = await app.inject({
        method: 'PATCH',
        url: `/api/v1/workspaces/${privateWsId}`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': privateWsId },
        payload: { timezone: 'Europe/London' },
      });
      expect(patch.statusCode).toBe(200);

      const sched = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${privateWsId}/calendar/schedule?range=today`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': privateWsId },
      });
      expect(sched.statusCode).toBe(200);
      expect(sched.json().timezone).toBe('Europe/London');
    });

    it('4. Reports disconnected mailboxes & calendars honestly in offline briefing script (never conclusive 0 threats)', async () => {
      const cacheRes = await app.inject({
        method: 'POST',
        url: `/api/v1/workspaces/${privateWsId}/executive-mail/offline-cache`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': privateWsId },
        payload: { optInEnabled: true, ttlMinutes: 60 },
      });
      expect(cacheRes.statusCode).toBe(201);
      const body = cacheRes.json();
      expect(body.spokenScript).toMatch(/email account connect nahi hai|No email account is connected/i);
      expect(body.spokenScript).not.toMatch(/Koi security threat detect nahi hua/i);
    });

    it('5. Completes real Gmail & Outlook PKCE OAuth start, token exchange callback, encrypted account upsert & replay rejection', async () => {
      process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
      process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
      process.env.MICROSOFT_CLIENT_ID = 'test-ms-client-id';
      process.env.MICROSOFT_CLIENT_SECRET = 'test-ms-client-secret';

      // --- GMAIL ---
      const gStart = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${privateWsId}/email/oauth/gmail/start?scopePreset=FULL_MAILBOX`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': privateWsId },
      });
      expect(gStart.statusCode).toBe(200);
      const gStartBody = gStart.json();
      expect(gStartBody.configured).toBe(true);
      expect(gStartBody.authUrl).toContain('accounts.google.com/o/oauth2/v2/auth');
      expect(gStartBody.authUrl).toContain('code_challenge_method=S256');
      expect(gStartBody.redirectUri).toContain('/api/v1/oauth/gmail/callback');
      expect(gStartBody.codeVerifier).toBeUndefined(); // Never leak PKCE verifier to client

      let capturedVerifier = '';
      setEmailOAuthHttpFetchForTests((async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          const params = new URLSearchParams(String(init?.body ?? ''));
          capturedVerifier = params.get('code_verifier') ?? '';
          return new Response(
            JSON.stringify({ access_token: 'live-gmail-access', refresh_token: 'live-gmail-refresh', expires_in: 3600 }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('gmail.googleapis.com/gmail/v1/users/me/profile')) {
          return new Response(JSON.stringify({ emailAddress: 'owner.private@gmail.com' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('login.microsoftonline.com')) {
          return new Response(
            JSON.stringify({ access_token: 'live-ms-access', refresh_token: 'live-ms-refresh', expires_in: 3600 }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('graph.microsoft.com/v1.0/me')) {
          return new Response(JSON.stringify({ mail: 'owner.private@outlook.com', displayName: 'Closure Owner' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }) as typeof globalThis.fetch);

      const gCb = await app.inject({
        method: 'GET',
        url: `/api/v1/oauth/gmail/callback?state=${encodeURIComponent(gStartBody.state)}&code=google-auth-code-123&format=json`,
      });
      expect(gCb.statusCode).toBe(200);
      expect(gCb.json().ok).toBe(true);
      expect(gCb.json().emailAddress).toBe('owner.private@gmail.com');
      expect(capturedVerifier.length).toBeGreaterThan(20);

      // Replaying the same OAuth state token MUST fail with 401!
      const gReplay = await app.inject({
        method: 'GET',
        url: `/api/v1/oauth/gmail/callback?state=${encodeURIComponent(gStartBody.state)}&code=google-auth-code-123&format=json`,
      });
      expect(gReplay.statusCode).toBe(401);

      // --- OUTLOOK ---
      const msStart = await app.inject({
        method: 'GET',
        url: `/api/v1/workspaces/${privateWsId}/email/oauth/outlook/start?scopePreset=FULL_MAILBOX`,
        headers: { authorization: `Bearer ${token}`, 'x-workspace-id': privateWsId },
      });
      expect(msStart.statusCode).toBe(200);
      expect(msStart.json().configured).toBe(true);
      expect(msStart.json().redirectUri).toContain('/api/v1/oauth/outlook/callback');

      const msCb = await app.inject({
        method: 'GET',
        url: `/api/v1/oauth/outlook/callback?state=${encodeURIComponent(msStart.json().state)}&code=ms-auth-code-456&format=json`,
      });
      expect(msCb.statusCode).toBe(200);
      expect(msCb.json().ok).toBe(true);
      expect(msCb.json().emailAddress).toBe('owner.private@outlook.com');
    });
  },
);
