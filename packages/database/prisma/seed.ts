import { PrismaClient } from '@prisma/client';
import { encryptSecret, hashPassword } from '@tazko/security';

const prisma = new PrismaClient();
const ENC_KEY = process.env.ENCRYPTION_KEY ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SECURITY BLOCK: Demo seed script is forbidden when NODE_ENV=production');
  }
  console.log('Seeding 4 TAZKO synthetic pilot workspaces (Retail, Pro Online Brand, Wholesale, Agency)...');

  // 1. Seed Development Users (Temporary local test accounts — NEVER deploy to production)
  const demoPasswordHash = hashPassword('TazkoDemo!2026');

  const superAdmin = await prisma.user.upsert({
    where: { email: 'admin@tazko.demo' },
    update: {},
    create: {
      email: 'admin@tazko.demo',
      name: 'TAZKO Platform Admin [DEMO]',
      passwordHash: demoPasswordHash,
      avatarInitials: 'SA',
      isSuperAdmin: true,
      emailVerifiedAt: new Date(),
      preferredLanguage: 'en',
    },
  });

  const owner = await prisma.user.upsert({
    where: { email: 'owner@tazko.demo' },
    update: {},
    create: {
      email: 'owner@tazko.demo',
      name: 'Farkhund Owner [DEMO]',
      passwordHash: demoPasswordHash,
      avatarInitials: 'FO',
      emailVerifiedAt: new Date(),
      preferredLanguage: 'ur',
    },
  });

  const agent = await prisma.user.upsert({
    where: { email: 'agent@tazko.demo' },
    update: {},
    create: {
      email: 'agent@tazko.demo',
      name: 'Sara Support [DEMO]',
      passwordHash: demoPasswordHash,
      avatarInitials: 'SS',
      emailVerifiedAt: new Date(),
      preferredLanguage: 'ur',
    },
  });

  // 2. Feature Flags
  const flags = [
    { key: 'ai_voice_orders', description: 'Voice-to-Order transcription & rate-list matching', enabled: true },
    { key: 'rider_portal', description: 'Tokenized mobile Rider Delivery Proof portal', enabled: true },
    { key: 'polite_wasooli', description: 'Polite AI Wasooli reminders with approval guard', enabled: true },
    { key: 'multi_app_broadcast', description: 'V2 targeted broadcast templates', enabled: false },
  ];
  for (const f of flags) {
    await prisma.featureFlag.upsert({
      where: { key: f.key },
      update: { description: f.description, enabled: f.enabled },
      create: f,
    });
  }

  // 3. Seed 3 Demo Workspaces
  const retailWs = await prisma.workspace.upsert({
    where: { slug: 'tazko-retail-demo' },
    update: {},
    create: {
      name: 'TAZKO Retail Demo (Al-Madina Karyana)',
      slug: 'tazko-retail-demo',
      mode: 'DUKAN',
      businessCategory: 'RETAIL_SHOP',
      defaultLanguage: 'ur',
      currency: 'PKR',
      aiTrustMode: 'COPILOT',
      paymentAccountDetails: 'Easypaisa / JazzCash: 0300-0000100 (Synthetic Demo Account)',
      subscriptionTier: 'DUKAN_PLUS',
      isDemoSeeded: true,
      onboardingCompleted: true,
      enabledModules: ['today', 'inbox', 'orders', 'khata', 'ratelist', 'riders', 'channels', 'reports'],
    },
  });

  const proWs = await prisma.workspace.upsert({
    where: { slug: 'tazko-business-pro-demo' },
    update: {},
    create: {
      name: 'TAZKO Business Pro Demo (UrbanThread Studio)',
      slug: 'tazko-business-pro-demo',
      mode: 'PRO',
      businessCategory: 'ONLINE_BRAND',
      defaultLanguage: 'ur',
      currency: 'PKR',
      aiTrustMode: 'COPILOT',
      paymentAccountDetails: 'Bank IBAN: PK00DEMO0000000000000101 (Synthetic Demo)',
      subscriptionTier: 'BUSINESS_PRO',
      isDemoSeeded: true,
      onboardingCompleted: true,
      enabledModules: ['today', 'inbox', 'orders', 'khata', 'brain', 'channels', 'contacts', 'commitments', 'team', 'reports'],
    },
  });

  const wholesaleWs = await prisma.workspace.upsert({
    where: { slug: 'tazko-wholesale-demo' },
    update: {},
    create: {
      name: 'TAZKO Wholesale Demo (Mandi Distributors)',
      slug: 'tazko-wholesale-demo',
      mode: 'DUKAN',
      businessCategory: 'WHOLESALER',
      defaultLanguage: 'ur',
      currency: 'PKR',
      aiTrustMode: 'COPILOT',
      subscriptionTier: 'WHOLESALE',
      isDemoSeeded: true,
      onboardingCompleted: true,
      enabledModules: ['today', 'inbox', 'orders', 'khata', 'ratelist', 'riders', 'channels', 'reports'],
    },
  });

  const agencyWs = await prisma.workspace.upsert({
    where: { slug: 'tazko-agency-demo' },
    update: {},
    create: {
      name: 'TAZKO Agency Demo (Apex Digital Agency)',
      slug: 'tazko-agency-demo',
      mode: 'PRO',
      businessCategory: 'AGENCY_SERVICES',
      defaultLanguage: 'en',
      currency: 'USD',
      aiTrustMode: 'COPILOT',
      paymentAccountDetails: 'SWIFT / Wire Demo IBAN: US00DEMO0000000104 (Synthetic Demo)',
      subscriptionTier: 'ENTERPRISE',
      isDemoSeeded: true,
      onboardingCompleted: true,
      enabledModules: ['today', 'inbox', 'orders', 'khata', 'brain', 'channels', 'contacts', 'commitments', 'team', 'reports'],
    },
  });

  // Memberships
  for (const ws of [retailWs, proWs, wholesaleWs, agencyWs]) {
    await prisma.workspaceMembership.upsert({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: owner.id } },
      update: {},
      create: { workspaceId: ws.id, userId: owner.id, role: 'OWNER' },
    });
    await prisma.workspaceMembership.upsert({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: agent.id } },
      update: {},
      create: { workspaceId: ws.id, userId: agent.id, role: 'AGENT' },
    });
    await prisma.workspaceMembership.upsert({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: superAdmin.id } },
      update: {},
      create: { workspaceId: ws.id, userId: superAdmin.id, role: 'SUPER_ADMIN' },
    });
  }

  // Seed Channels for Retail & Pro Workspaces
  for (const ws of [retailWs, proWs]) {
    const webchatKey = `wk_${ws.slug}_demo_key`;
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: ws.id, provider: 'WEBCHAT' } },
      update: {},
      create: {
        workspaceId: ws.id,
        provider: 'WEBCHAT',
        displayName: 'Website Live Chat Widget',
        accountLabel: `widget://${ws.slug}`,
        status: 'CONNECTED',
        encryptedCredentials: encryptSecret(JSON.stringify({ widgetKey: webchatKey }), ENC_KEY),
        sandboxMode: false,
      },
    });
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: ws.id, provider: 'WHATSAPP' } },
      update: {},
      create: {
        workspaceId: ws.id,
        provider: 'WHATSAPP',
        displayName: 'WhatsApp Business Cloud API',
        accountLabel: '+92 300 0000100 (Sandbox Mode)',
        status: 'SANDBOX_MODE',
        encryptedCredentials: encryptSecret(JSON.stringify({ sandboxMode: true, verifyToken: 'tazko-wa-verify-dev' }), ENC_KEY),
        sandboxMode: true,
      },
    });
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: ws.id, provider: 'TELEGRAM' } },
      update: {},
      create: {
        workspaceId: ws.id,
        provider: 'TELEGRAM',
        displayName: 'Telegram Bot API',
        accountLabel: '@TazkoDemo_bot (Sandbox Mode)',
        status: 'SANDBOX_MODE',
        encryptedCredentials: encryptSecret(JSON.stringify({ sandboxMode: true, webhookSecret: 'tazko-tg-secret-dev' }), ENC_KEY),
        sandboxMode: true,
      },
    });
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: ws.id, provider: 'MESSENGER' } },
      update: {},
      create: {
        workspaceId: ws.id,
        provider: 'MESSENGER',
        displayName: 'Facebook Messenger',
        status: 'NOT_CONFIGURED',
      },
    });
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: ws.id, provider: 'INSTAGRAM' } },
      update: {},
      create: {
        workspaceId: ws.id,
        provider: 'INSTAGRAM',
        displayName: 'Instagram Direct Messages',
        status: 'NOT_CONFIGURED',
      },
    });
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: ws.id, provider: 'LINKEDIN' } },
      update: {},
      create: {
        workspaceId: ws.id,
        provider: 'LINKEDIN',
        displayName: 'LinkedIn Messaging',
        status: 'APPROVAL_REQUIRED',
      },
    });
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: ws.id, provider: 'X_DM' } },
      update: {},
      create: {
        workspaceId: ws.id,
        provider: 'X_DM',
        displayName: 'X Direct Messages',
        status: 'APPROVAL_REQUIRED',
      },
    });
  }

  // Seed Rate List for Retail Demo (only if empty)
  const existingRateCount = await prisma.rateListItem.count({ where: { workspaceId: retailWs.id } });
  if (existingRateCount === 0) {
    await prisma.rateListItem.createMany({
      data: [
        { workspaceId: retailWs.id, name: 'Chakki Aata', category: 'Staples', unit: 'kg', unitPrice: '140.00', aliases: ['aata', 'ata', 'flour', 'آٹا'] },
        { workspaceId: retailWs.id, name: 'Super Basmati Chawal', category: 'Staples', unit: 'kg', unitPrice: '340.00', aliases: ['chawal', 'rice', 'basmati', 'چاول'] },
        { workspaceId: retailWs.id, name: 'Dalda Cooking Oil', category: 'Oil & Ghee', unit: 'litre', unitPrice: '560.00', aliases: ['oil', 'tel', 'cooking oil', 'dalda', 'تیل'] },
        { workspaceId: retailWs.id, name: 'Cheeni (Sugar)', category: 'Staples', unit: 'kg', unitPrice: '155.00', aliases: ['chini', 'cheeni', 'sugar', 'چینی'] },
        { workspaceId: retailWs.id, name: 'Tapal Danedar Tea', category: 'Beverages', unit: 'pack', unitPrice: '480.00', aliases: ['chai', 'patti', 'tea', 'tapal'] },
        { workspaceId: retailWs.id, name: 'Fresh Milk', category: 'Dairy', unit: 'litre', unitPrice: '220.00', aliases: ['doodh', 'milk', 'دودھ'] },
        { workspaceId: retailWs.id, name: 'Daal Masoor', category: 'Pulses', unit: 'kg', unitPrice: '320.00', aliases: ['daal', 'dal', 'masoor'] },
        { workspaceId: retailWs.id, name: 'Farm Eggs', category: 'Dairy', unit: 'dozen', unitPrice: '360.00', aliases: ['anday', 'eggs', 'anda'] },
      ],
    });
  }

  // Seed Riders for Retail Demo
  const existingRiders = await prisma.rider.count({ where: { workspaceId: retailWs.id } });
  let demoRiderId: string;
  if (existingRiders === 0) {
    const rider = await prisma.rider.create({
      data: {
        workspaceId: retailWs.id,
        name: 'Kamran Rider [DEMO]',
        phone: '+92 300 0000199',
        vehicleInfo: 'Honda CD-70 (Synthetic Demo)',
      },
    });
    demoRiderId = rider.id;
  } else {
    demoRiderId = (await prisma.rider.findFirst({ where: { workspaceId: retailWs.id } }))!.id;
  }

  // Seed Customers, Conversations, Messages, Orders, Khata & Commitments for Pro & Retail
  const existingRetailCustomers = await prisma.customer.count({ where: { workspaceId: retailWs.id } });
  if (existingRetailCustomers === 0) {
    const tariq = await prisma.customer.create({
      data: {
        workspaceId: retailWs.id,
        name: 'Tariq Mahmood [DEMO]',
        phone: '+92 300 0000101',
        savedAddress: 'House 14-B, Block G, Model Town (Synthetic)',
        creditLimit: '15000.00',
        khataBalance: '4500.00',
        preferredLang: 'ur',
        verifiedByRider: true,
        tags: ['Regular', 'Khata'],
        identities: {
          create: [{ workspaceId: retailWs.id, provider: 'WHATSAPP', externalUserId: '923000000101', verified: true }],
        },
      },
    });

    await prisma.khataTransaction.create({
      data: {
        workspaceId: retailWs.id,
        customerId: tariq.id,
        type: 'OPENING_BALANCE',
        source: 'MANUAL',
        amount: '4500.00',
        balanceAfter: '4500.00',
        note: 'Synthetic demo opening balance',
        idempotencyKey: `seed_opening_${tariq.id}`,
      },
    });

    const zainab = await prisma.customer.create({
      data: {
        workspaceId: retailWs.id,
        name: 'Zainab Ali [DEMO]',
        phone: '+92 300 0000102',
        isProvisional: true,
        creditLimit: '5000.00',
        khataBalance: '0.00',
        preferredLang: 'ur',
        tags: ['New Contact'],
        identities: {
          create: [{ workspaceId: retailWs.id, provider: 'WHATSAPP', externalUserId: '923000000102', verified: false }],
        },
      },
    });

    const convZainab = await prisma.conversation.create({
      data: {
        workspaceId: retailWs.id,
        customerId: zainab.id,
        primaryChannel: 'WHATSAPP',
        priority: 'HIGH',
        unreadCount: 1,
        labels: ['Voice Order', 'New Customer'],
        lastMessagePreview: 'Do kilo aata, ek kilo chawal aur teen litre oil bhej dein.',
        metaWindowExpiresAt: new Date(Date.now() + 22 * 60 * 60 * 1000),
      },
    });

    const msgZainab = await prisma.message.create({
      data: {
        workspaceId: retailWs.id,
        conversationId: convZainab.id,
        provider: 'WHATSAPP',
        direction: 'INBOUND',
        contentType: 'VOICE',
        body: 'Do kilo aata, ek kilo chawal aur teen litre oil bhej dein.',
        transcript: 'Do kilo aata, ek kilo chawal aur teen litre oil bhej dein.',
        detectedLanguage: 'ur',
      },
    });

    await prisma.commitment.create({
      data: {
        workspaceId: retailWs.id,
        customerId: zainab.id,
        conversationId: convZainab.id,
        sourceMessageId: msgZainab.id,
        owner: 'MINE',
        summary: 'Confirm delivery address & dispatch 2kg aata, 1kg chawal, 3L oil',
        evidenceQuote: 'Do kilo aata, ek kilo chawal aur teen litre oil bhej dein.',
        dueAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        status: 'UPCOMING',
      },
    });

    const convTariq = await prisma.conversation.create({
      data: {
        workspaceId: retailWs.id,
        customerId: tariq.id,
        primaryChannel: 'WHATSAPP',
        priority: 'NORMAL',
        unreadCount: 0,
        labels: ['Khata Regular'],
        lastMessagePreview: 'Bhai kal shaam ko 2,000 wasooli bhej doon ga.',
        metaWindowExpiresAt: new Date(Date.now() + 18 * 60 * 60 * 1000),
      },
    });

    const msgTariq = await prisma.message.create({
      data: {
        workspaceId: retailWs.id,
        conversationId: convTariq.id,
        provider: 'WHATSAPP',
        direction: 'INBOUND',
        contentType: 'TEXT',
        body: 'Bhai kal shaam ko 2,000 wasooli bhej doon ga.',
        detectedLanguage: 'ur',
      },
    });

    await prisma.commitment.create({
      data: {
        workspaceId: retailWs.id,
        customerId: tariq.id,
        conversationId: convTariq.id,
        sourceMessageId: msgTariq.id,
        owner: 'THEIRS',
        summary: 'Tariq promised Rs. 2,000 Udhaar Khata payment',
        evidenceQuote: 'Bhai kal shaam ko 2,000 wasooli bhej doon ga.',
        dueAt: new Date(Date.now() - 4 * 60 * 60 * 1000),
        status: 'OVERDUE',
      },
    });

    // Seed sample AI Rule & Knowledge Doc for Retail
    await prisma.aiRule.create({
      data: {
        workspaceId: retailWs.id,
        name: 'Missing Address Prompt',
        plainTextRule: 'Agar customer order bheje aur address na likhe to politely address ya WhatsApp location pin maang lo.',
        structuredJson: { trigger: 'order_without_address', action: 'draft_address_request', requiresApproval: true },
        enabled: true,
        requiresApproval: true,
      },
    });

    await prisma.knowledgeDoc.create({
      data: {
        workspaceId: retailWs.id,
        title: 'Store Delivery Policy [DEMO]',
        sourceType: 'POLICY',
        content: 'Delivery charges Rs. 100 within 3km. Free delivery above Rs. 2,000. Store hours: 8 AM to 11 PM.',
        indexedAt: new Date(),
      },
    });
  }

  // Seed Pro Workspace Data
  const existingProCustomers = await prisma.customer.count({ where: { workspaceId: proWs.id } });
  if (existingProCustomers === 0) {
    const usman = await prisma.customer.create({
      data: {
        workspaceId: proWs.id,
        name: 'Usman Builders [DEMO]',
        phone: '+92 300 0000201',
        email: 'usman.demo@example.invalid',
        savedAddress: 'Gulberg III, Lahore (Synthetic)',
        creditLimit: '100000.00',
        khataBalance: '18500.00',
        preferredLang: 'ur',
        tags: ['VIP', 'Bulk Quote'],
        identities: {
          create: [
            { workspaceId: proWs.id, provider: 'WHATSAPP', externalUserId: '923000000201', verified: true },
            { workspaceId: proWs.id, provider: 'TELEGRAM', externalUserId: 'tg_usman_demo', verified: true },
          ],
        },
      },
    });

    const convUsman = await prisma.conversation.create({
      data: {
        workspaceId: proWs.id,
        customerId: usman.id,
        primaryChannel: 'WHATSAPP',
        priority: 'URGENT',
        assignedAgentId: agent.id,
        unreadCount: 2,
        labels: ['Hot Lead', 'VIP'],
        lastMessagePreview: 'Bhai 14 ghante ho gaye 50 custom logo jackets ka quote nahi mila!',
        metaWindowExpiresAt: new Date(Date.now() + 10 * 60 * 60 * 1000),
      },
    });

    const msgUsman = await prisma.message.create({
      data: {
        workspaceId: proWs.id,
        conversationId: convUsman.id,
        provider: 'WHATSAPP',
        direction: 'INBOUND',
        contentType: 'TEXT',
        body: 'Bhai 14 ghante ho gaye 50 custom logo jackets ka quote nahi mila! Jaldi final rate bhej dein.',
        detectedLanguage: 'ur',
      },
    });

    await prisma.message.create({
      data: {
        workspaceId: proWs.id,
        conversationId: convUsman.id,
        provider: 'WHATSAPP',
        direction: 'NOTE',
        contentType: 'TEXT',
        body: 'Internal Note: Wholesale rate for 50 jackets is Rs. 2,280/pc (20% off). Do not share cost sheet externally.',
        senderUserId: owner.id,
      },
    });

    await prisma.commitment.create({
      data: {
        workspaceId: proWs.id,
        customerId: usman.id,
        conversationId: convUsman.id,
        sourceMessageId: msgUsman.id,
        owner: 'MINE',
        summary: 'Send 50 custom logo jackets bulk quote to Usman Builders',
        evidenceQuote: 'Bhai 14 ghante ho gaye 50 custom logo jackets ka quote nahi mila!',
        dueAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        status: 'OVERDUE',
      },
    });

    await prisma.aiRule.createMany({
      data: [
        {
          workspaceId: proWs.id,
          name: 'Wholesale Discount Rule',
          plainTextRule: '10+ pieces par 20% wholesale discount quote draft karo aur Hot Lead tag lagao.',
          structuredJson: { trigger: 'bulk_quantity_10_plus', action: 'draft_discount_20_percent', requiresApproval: true },
          enabled: true,
          requiresApproval: true,
        },
        {
          workspaceId: proWs.id,
          name: 'SLA Escalation Alert',
          plainTextRule: 'Agar VIP client 4 ghante se zyada wait kare to Manager ko urgent notify karo.',
          structuredJson: { trigger: 'vip_sla_breach_4h', action: 'notify_manager', requiresApproval: false },
          enabled: true,
          requiresApproval: false,
        },
      ],
    });

    await prisma.knowledgeDoc.create({
      data: {
        workspaceId: proWs.id,
        title: 'UrbanThread Wholesale Pricing & FAQ [DEMO]',
        sourceType: 'FAQ',
        content: 'Custom logo jackets: Rs. 2,850 retail, Rs. 2,280 for 10+ pcs (20% off). Hoodies: Rs. 2,500 retail. Delivery across Pakistan in 3-5 working days.',
        indexedAt: new Date(),
      },
    });
  }

  // Seed 4th Pilot Workspace (Agency Demo)
  const existingAgencyCustomers = await prisma.customer.count({ where: { workspaceId: agencyWs.id } });
  if (existingAgencyCustomers === 0) {
    await prisma.channelConnection.upsert({
      where: { workspaceId_provider: { workspaceId: agencyWs.id, provider: 'WEBCHAT' } },
      update: {},
      create: {
        workspaceId: agencyWs.id,
        provider: 'WEBCHAT',
        displayName: 'Website Live Chat Widget',
        accountLabel: `widget://${agencyWs.slug}`,
        status: 'CONNECTED',
        encryptedCredentials: encryptSecret(JSON.stringify({ widgetKey: `wk_${agencyWs.slug}_demo` }), ENC_KEY),
      },
    });
    const client = await prisma.customer.create({
      data: {
        workspaceId: agencyWs.id,
        name: 'Sarah Jenkins [DEMO]',
        email: 'sarah.agency.demo@example.invalid',
        preferredLang: 'en',
        tags: ['Retainer', 'Dubai'],
      },
    });
    const conv = await prisma.conversation.create({
      data: {
        workspaceId: agencyWs.id,
        customerId: client.id,
        primaryChannel: 'WEBCHAT',
        priority: 'HIGH',
        unreadCount: 1,
        lastMessagePreview: 'Please send the revised Q4 retainer proposal before 4 PM.',
      },
    });
    await prisma.message.create({
      data: {
        workspaceId: agencyWs.id,
        conversationId: conv.id,
        provider: 'WEBCHAT',
        direction: 'INBOUND',
        body: 'Please send the revised Q4 retainer proposal before 4 PM.',
      },
    });
    await prisma.commitment.create({
      data: {
        workspaceId: agencyWs.id,
        customerId: client.id,
        conversationId: conv.id,
        owner: 'MINE',
        summary: 'Deliver revised Q4 retainer PDF invoice & proposal by 4 PM',
        status: 'UPCOMING',
      },
    });
  }

  console.log(`Seed complete! 4 pilot workspaces ready: ${retailWs.slug}, ${proWs.slug}, ${wholesaleWs.slug}, ${agencyWs.slug}`);
  console.log('Local dev test accounts (password: TazkoDemo!2026): owner@tazko.demo | agent@tazko.demo | admin@tazko.demo');
  void demoRiderId;
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
