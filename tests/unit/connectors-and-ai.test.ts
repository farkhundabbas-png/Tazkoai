import {
  AI_PROVIDER_CAPABILITIES,
  AiFirewallBlockedError,
  AiGateway,
  classifyModelError,
  createSyntheticAudioWav,
  createSyntheticReceiptPng,
  evaluateToneGuard,
  resolveModelForTask,
  sanitizeProviderError,
  suggestModelAlternatives,
  validateAiEndpointUrl,
  type DiscoveredModel,
} from '@tazko/ai';
import { getConnector } from '@tazko/connectors';
import { parseSlashCommand, TAZKO_LANGUAGES } from '@tazko/shared';
import { describe, expect, it } from 'vitest';

describe('@tazko/connectors, @tazko/ai & @tazko/shared', () => {
  it('preserves all 25 languages including 4 RTL languages', () => {
    expect(TAZKO_LANGUAGES).toHaveLength(25);
    const rtlCodes = TAZKO_LANGUAGES.filter((l) => l.rtl).map((l) => l.code);
    expect(rtlCodes).toEqual(['urdu_script', 'ar', 'ps', 'fa']);
  });

  it('parses slash commands for cross-contact channel routing and internal notes', () => {
    const wa = parseSlashCommand('/whatsapp Usman Your order is ready', ['Usman Builders', 'Bilal Khan']);
    expect(wa).toMatchObject({
      kind: 'channel',
      channel: 'WHATSAPP',
      targetQuery: 'Usman Builders',
      body: 'Your order is ready',
    });

    const note = parseSlashCommand('/note VIP client give 20% off');
    expect(note).toEqual({ kind: 'note', rawCommand: '/note', body: 'VIP client give 20% off' });
  });

  it('normalizes official WhatsApp & Telegram webhooks cleanly', () => {
    const wa = getConnector('WHATSAPP');
    const waEvents = wa.normalizeInboundWebhook({
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: '923000000111', profile: { name: 'Ali Test' } }],
                messages: [{ id: 'wamid.1', from: '923000000111', timestamp: '1700000000', type: 'text', text: { body: 'Salam' } }],
              },
            },
          ],
        },
      ],
    });
    expect(waEvents).toHaveLength(1);
    expect(waEvents[0]).toMatchObject({
      provider: 'WHATSAPP',
      providerEventId: 'wamid.1',
      senderName: 'Ali Test',
      body: 'Salam',
    });

    const tg = getConnector('TELEGRAM');
    const tgEvents = tg.normalizeInboundWebhook({
      update_id: 99,
      message: { message_id: 5, date: 1700000000, text: 'Hello TG', chat: { id: 12345 }, from: { first_name: 'Sara' } },
    });
    expect(tgEvents[0]).toMatchObject({ provider: 'TELEGRAM', externalSenderId: '12345', body: 'Hello TG' });
  });

  it('enforces AI Firewall and detects harsh tone with calm rewrite', async () => {
    const gateway = new AiGateway();
    await expect(
      gateway.draftReply({
        workspaceId: 'ws_1',
        customerName: 'Usman',
        recentMessages: [{ direction: 'INBOUND', body: 'Quote please' }],
        targetLang: 'ur',
        aiFirewallLocked: true,
        providerConfigs: [],
      }),
    ).rejects.toThrow(AiFirewallBlockedError);

    const tone = evaluateToneGuard('Bhai no refund milega');
    expect(tone.flagged).toBe(true);
    expect(tone.suggestedRewrite).toBeTruthy();
  });

  it('routes capabilities independently and never routes embeddings to text chat models', () => {
    expect(AI_PROVIDER_CAPABILITIES.gemini.recommendedEmbeddingModel).toBe('gemini-embedding-001');
    expect(AI_PROVIDER_CAPABILITIES.gemini.recommendedEmbeddingModel).not.toBe('text-embedding-004');

    const cfg = {
      provider: 'gemini' as const,
      lightModel: 'gemini-3.5-flash-lite',
      heavyModel: 'gemini-3.5-flash',
      visionModel: 'gemini-3.5-flash',
      audioModel: 'gemini-3.5-flash',
      embeddingModel: 'gemini-embedding-001',
    };
    expect(resolveModelForTask(cfg, 'draft')).toBe('gemini-3.5-flash-lite');
    expect(resolveModelForTask(cfg, 'ask')).toBe('gemini-3.5-flash');
    expect(resolveModelForTask(cfg, 'vision')).toBe('gemini-3.5-flash');
    expect(resolveModelForTask(cfg, 'audio')).toBe('gemini-3.5-flash');
    expect(resolveModelForTask(cfg, 'embeddings')).toBe('gemini-embedding-001');

    // Anthropic has no embeddings API: must return null, NEVER lightModel!
    const anthropicCfg = {
      provider: 'anthropic' as const,
      lightModel: 'claude-3-5-haiku-latest',
      heavyModel: 'claude-sonnet-4-20250514',
    };
    expect(resolveModelForTask(anthropicCfg, 'embeddings')).toBeNull();
  });

  it('classifies model retirement errors, recommends compatible alternatives, and redacts API keys', () => {
    const retired = classifyModelError(404, 'models/text-embedding-004 is not found for API version v1beta');
    expect(retired.code).toBe('MODEL_NOT_FOUND');
    expect(retired.modelRelated).toBe(true);

    const rate = classifyModelError(429, 'RESOURCE_EXHAUSTED: rate limit exceeded');
    expect(rate.code).toBe('RATE_LIMITED');
    expect(rate.retryable).toBe(true);

    const auth = classifyModelError(401, 'API key not valid');
    expect(auth.code).toBe('AUTH_INVALID');

    const discovered: DiscoveredModel[] = [
      {
        id: 'gemini-embedding-001',
        displayName: 'Gemini Embedding 001',
        description: 'Text embeddings',
        provider: 'gemini',
        supportedMethods: ['embedContent'],
        capabilities: { text: false, structuredJson: false, translation: false, vision: false, audio: false, embeddings: true },
        recommendedFor: ['embeddings'],
        status: 'AVAILABLE',
        costTier: 'economy',
      },
      {
        id: 'gemini-3.5-flash-lite',
        displayName: 'Gemini 3.5 Flash Lite',
        description: 'Economy chat',
        provider: 'gemini',
        supportedMethods: ['generateContent'],
        capabilities: { text: true, structuredJson: true, translation: true, vision: true, audio: true, embeddings: false },
        recommendedFor: ['text'],
        status: 'AVAILABLE',
        costTier: 'economy',
      },
    ];
    const recs = suggestModelAlternatives('embeddings', 'text-embedding-004', discovered, 'gemini');
    expect(recs).toHaveLength(1);
    expect(recs[0]?.suggestedModel).toBe('gemini-embedding-001');
    expect(recs[0]?.requiresReindex).toBe(true);

    const fakeGoogleKey = ['AIza', 'DummyTestKeyRedaction123456'].join('');
    const fakeOpenAiKey = ['sk-', 'dummytestkey9876543210'].join('');
    const sanitized = sanitizeProviderError(`Failed calling https://api.example.com?key=${fakeGoogleKey} with Bearer ${fakeOpenAiKey}`);
    expect(sanitized).not.toContain('DummyTestKeyRedaction');
    expect(sanitized).not.toContain('dummytestkey9876543210');
    expect(sanitized).toContain('[REDACTED');
  });

  it('enforces SSRF protection on custom AI endpoints and generates valid synthetic PNG & WAV probe buffers', () => {
    expect(validateAiEndpointUrl('openai_compatible', 'http://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateAiEndpointUrl('openai_compatible', 'http://127.0.0.1:8080/v1').ok).toBe(false);
    expect(validateAiEndpointUrl('openai_compatible', 'https://api.groq.com/openai/v1').ok).toBe(true);
    expect(validateAiEndpointUrl('local', 'http://127.0.0.1:11434/v1').ok).toBe(true);

    const png = createSyntheticReceiptPng();
    expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(png.length).toBeGreaterThan(80);

    const wav = createSyntheticAudioWav();
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.length).toBeGreaterThan(1000);
  });

  it('supports Azure OpenAI 8-capability routing (TTS + Realtime) and reports NOT_CONFIGURED honestly when missing endpoint/credentials', async () => {
    expect(AI_PROVIDER_CAPABILITIES.azure_openai.supportsTts).toBe(true);
    expect(AI_PROVIDER_CAPABILITIES.azure_openai.supportsRealtime).toBe(true);
    expect(AI_PROVIDER_CAPABILITIES.gemini.supportsRealtime).toBe(false);

    const azureCfg = {
      provider: 'azure_openai' as const,
      baseUrl: 'https://my-tazko.openai.azure.com',
      apiVersion: '2024-10-21',
      lightModel: 'my-mini-deploy',
      heavyModel: 'my-4o-deploy',
      audioModel: 'my-whisper-deploy',
      embeddingModel: 'my-embed-deploy',
      ttsModel: 'my-tts-deploy',
      realtimeModel: 'my-realtime-deploy',
    };
    expect(resolveModelForTask(azureCfg, 'tts')).toBe('my-tts-deploy');
    expect(resolveModelForTask(azureCfg, 'realtime')).toBe('my-realtime-deploy');
    expect(resolveModelForTask(azureCfg, 'audio')).toBe('my-whisper-deploy');
    expect(resolveModelForTask({ provider: 'gemini', lightModel: 'gemini-3.5-flash-lite', heavyModel: 'gemini-3.5-flash' }, 'realtime')).toBeNull();

    const gateway = new AiGateway();
    const res = await gateway.testSingleCapability(azureCfg, 'realtime');
    expect(res.status).toBe('NOT_CONFIGURED');
  });
});
