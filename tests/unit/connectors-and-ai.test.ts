import { AiFirewallBlockedError, AiGateway, evaluateToneGuard } from '@tazko/ai';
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
});
