// ============================================================================
// RelayAI v2 — Interactive Prototype Seed Data (Bilingual EN + Roman Urdu)
// ============================================================================

const TEAM_AGENTS = [
  'Unassigned',
  'Ahmed (Sales)',
  'Sara (Support)',
  'Rawish (Dispatch)'
];

const CHANNELS = {
  whatsapp: {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    short: 'WhatsApp',
    cmd: '/whatsapp',
    color: '#25D366',
    bg: 'rgba(37, 211, 102, 0.14)',
    connected: true,
    account: '+92 300 8492011 (UrbanThread Studio)',
    apiType: 'Official Meta Cloud API',
    desc: 'Receive customer chats, voice notes, catalogs & payment screenshots officially with zero account risk.'
  },
  telegram: {
    id: 'telegram',
    name: 'Telegram',
    short: 'Telegram',
    cmd: '/tg',
    color: '#2AABEE',
    bg: 'rgba(42, 171, 238, 0.14)',
    connected: true,
    account: '@UrbanThreadSupport_bot',
    apiType: 'Official Telegram API',
    desc: 'Instant private messages, client groups, large files & voice notes in one timeline.'
  },
  messenger: {
    id: 'messenger',
    name: 'Facebook Messenger',
    short: 'Messenger',
    cmd: '/fb',
    color: '#0084FF',
    bg: 'rgba(0, 132, 255, 0.14)',
    connected: true,
    account: 'fb.com/UrbanThreadOfficial',
    apiType: 'Meta Page Messaging',
    desc: 'Reply to Facebook Page DMs, ad inquiries, and comments-to-DM automatically.'
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram DM',
    short: 'Instagram',
    cmd: '/ig',
    color: '#E1306C',
    bg: 'rgba(225, 48, 108, 0.14)',
    connected: true,
    account: '@urbanthread.pk',
    apiType: 'Meta IG Messaging API',
    desc: 'Capture story replies, reel inquiries, and direct orders without opening Instagram.'
  },
  email: {
    id: 'email',
    name: 'Business Email',
    short: 'Email',
    cmd: '/email',
    color: '#EA4335',
    bg: 'rgba(234, 67, 53, 0.14)',
    connected: true,
    account: 'hello@urbanthread.co',
    apiType: 'Gmail / Outlook OAuth',
    desc: 'Merge formal proposals and client emails directly into each customer timeline.'
  },
  sms: {
    id: 'sms',
    name: 'SMS & Webchat',
    short: 'SMS',
    cmd: '/sms',
    color: '#8B5CF6',
    bg: 'rgba(139, 92, 246, 0.14)',
    connected: false,
    account: 'Not connected yet',
    apiType: 'Twilio / Website Widget',
    desc: 'Capture website visitors and send instant order confirmation SMS updates.'
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn Messages',
    short: 'LinkedIn',
    cmd: '/linkedin',
    color: '#0A66C2',
    bg: 'rgba(10, 102, 194, 0.14)',
    connected: false,
    account: 'Not connected yet',
    apiType: 'Official Partner Sync',
    desc: 'Keep B2B leads and agency deal discussions synced alongside WhatsApp & Email.'
  },
  x: {
    id: 'x',
    name: 'X (Twitter) DM',
    short: 'X DM',
    cmd: '/x',
    color: '#111827',
    bg: 'rgba(100, 116, 139, 0.16)',
    connected: false,
    account: 'Not connected yet',
    apiType: 'X Direct Message API',
    desc: 'Never miss brand support DMs or partnership requests on X.'
  }
};

function getChannelSvg(id, size = 15) {
  const icons = {
    whatsapp: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2Z" fill="#25D366"/><path d="M16.5 14.3c-.2-.1-1.4-.7-1.6-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1-.9-.4-2.1-1.3-2.9-2.6-.1-.2 0-.4.1-.5l.6-.7c.1-.2.1-.3.1-.5l-.7-1.7c-.2-.4-.4-.4-.5-.4h-.5c-.2 0-.5.1-.7.3-.7.7-1 1.7-.7 2.8.5 1.8 2.1 3.7 4.2 4.6 1.6.7 2.4.6 3 .5.5-.1 1.4-.6 1.6-1.2.2-.6.2-1.1.1-1.2-.1-.1-.2-.1-.4-.2Z" fill="#fff"/></svg>`,
    telegram: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" fill="#2AABEE"/><path d="M16.9 7.6 6.2 11.7c-.7.3-.7.7-.1.9l2.7.8 6.4-4c.3-.2.6-.1.4.1l-5.2 4.7-.2 2.9c.3 0 .4-.1.6-.3l1.4-1.3 2.9 2.1c.5.3.9.1 1-.5l1.8-8.6c.2-.8-.3-1.1-1-.9Z" fill="#fff"/></svg>`,
    messenger: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><path d="M12 2C6.48 2 2 6.14 2 11.25c0 2.91 1.45 5.5 3.72 7.2V22l3.4-1.87c.91.25 1.87.39 2.88.39 5.52 0 10-4.14 10-9.25S17.52 2 12 2Z" fill="#0084FF"/><path d="m13 14.3-2.55-2.72-4.95 2.72 5.45-5.78 2.6 2.72 4.9-2.72-5.45 5.78Z" fill="#fff"/></svg>`,
    instagram: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><rect x="2" y="2" width="20" height="20" rx="6" fill="#E1306C"/><circle cx="12" cy="12" r="4.2" stroke="#fff" stroke-width="2"/><circle cx="17.3" cy="6.7" r="1.2" fill="#fff"/></svg>`,
    email: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><rect x="2" y="4" width="20" height="16" rx="3" fill="#EA4335"/><path d="m3 6 9 6.5L21 6" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    sms: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><rect x="2" y="3" width="20" height="15" rx="4" fill="#8B5CF6"/><path d="M7 18v3l4-3" fill="#8B5CF6"/><circle cx="8.5" cy="10.5" r="1.2" fill="#fff"/><circle cx="12" cy="10.5" r="1.2" fill="#fff"/><circle cx="15.5" cy="10.5" r="1.2" fill="#fff"/></svg>`,
    linkedin: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><rect x="2" y="2" width="20" height="20" rx="4" fill="#0A66C2"/><path d="M7.5 10v7M7.5 7.2v.1M11 17v-4.2c0-1.5 1-2.5 2.4-2.5 1.3 0 2.1.8 2.1 2.4V17" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>`,
    x: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"><rect x="2" y="2" width="20" height="20" rx="5" fill="#1E293B"/><path d="m7.5 7 9 10m0-10-9 10" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>`
  };
  return icons[id] || icons.whatsapp;
}

const CONTACTS = [
  {
    id: 'new_zainab',
    name: '+92 315 8840291',
    isNewCustomer: true,
    detectedProfile: {
      name: 'Zainab Ali',
      phone: '+92 315 8840291',
      address: 'Flat 12-C, Clifton Block 5, Karachi',
      items: '2kg Aata, 1kg Basmati Chawal, 1L Dalda Oil',
      total: 1140
    },
    savedProfile: null,
    role: 'New Unsaved Number • First Order',
    initials: 'NEW',
    color: '#F59E0B',
    assignedTo: 'Unassigned',
    channels: ['whatsapp'],
    defaultChannel: 'whatsapp',
    lastTime: 'Just now',
    unread: 1,
    category: ['urgent', 'needs_reply', 'hot_lead'],
    tag: { text: '🆕 New Contact', type: 'amber' },
    dealValue: 'Rs. 1,140',
    mood: 'First-Time Buyer',
    windowStatus: { open: true, label: 'Free reply: 24h left' },
    aiLocked: false,
    summaryBullets: [
      { text: 'First-time unsaved number — AI detected Name: Zainab Ali & Address: Flat 12-C, Clifton Block 5.', msgId: 'm_zainab_1' },
      { text: 'Auto-calculated from Shop Rate List: 2kg Aata (260) + 1kg Chawal (340) + 1L Oil (540) = Rs. 1,140.', msgId: 'm_zainab_1' },
      { text: 'Will auto-save Profile + Udhaar Khata automatically on First Delivery (or click Save now).', msgId: 'm_zainab_1' }
    ],
    extractedOrder: {
      orderId: 'ORD-1043',
      confirmed: false,
      items: '2kg Aata, 1kg Basmati Chawal, 1L Dalda Oil',
      address: 'Flat 12-C, Clifton Block 5, Karachi',
      payment: 'Rs. 1,140 (COD / First Delivery)',
      total: 'Rs. 1,140'
    },
    quickReplies: [
      'Salam Zainab ji! Aapka pehla order (2kg Aata, 1kg Chawal, 1L Oil — Total Rs. 1,140) confirm ho gaya. Rider 20 min mein Flat 12-C Clifton pahunch raha hai 🙌',
      'Welcome! Your first order total is Rs. 1,140. Dispatching rider to Flat 12-C, Clifton Block 5 now!'
    ],
    messages: [
      {
        id: 'm_zainab_1',
        dir: 'in',
        channel: 'whatsapp',
        time: 'Just now',
        type: 'text',
        text: 'Salam bhai, main Zainab Ali bol rahi hun Flat 12-C Clifton Block 5 se. Pehli baar order kar rahi hun — 2 kilo aata, 1 kilo chawal aur 1 litre dalda oil bhej dein, total bata dein kitna hua?'
      }
    ]
  },
  {
    id: 'bilal',
    name: 'Bilal Khan',
    role: 'Repeat Buyer • Karachi',
    initials: 'BK',
    color: '#4F46E5',
    assignedTo: 'Sara (Support)',
    channels: ['whatsapp', 'telegram'],
    defaultChannel: 'whatsapp',
    lastTime: '2m ago',
    unread: 2,
    category: ['urgent', 'needs_reply', 'hot_lead'],
    tag: { text: 'Order Ready', type: 'emerald' },
    dealValue: 'Rs. 8,500',
    mood: 'Happy & Ready to Buy',
    windowStatus: { open: true, label: 'Free reply: 21h left' },
    aiLocked: false,
    summaryBullets: [
      { text: 'Voice note mein 2 Black Hoodies (M) aur 1 White Hoodie (L) order ki hain — delivery Gulshan Block 4.', msgId: 'm_bilal_2' },
      { text: 'Easypaisa payment screenshot (Rs. 8,500 • Ref #EP-98421) verify ho chuka hai.', msgId: 'm_bilal_3' },
      { text: 'Telegram par same person ne delivery tracking link manga hai.', msgId: 'm_bilal_4' }
    ],
    extractedOrder: {
      orderId: 'ORD-1042',
      confirmed: false,
      items: '2x Black Hoodie (M), 1x White Hoodie (L)',
      address: 'House 42-B, Gulshan-e-Iqbal Block 4, Karachi',
      payment: 'Rs. 8,500 (Verified • Easypaisa #EP-98421)',
      total: 'Rs. 8,500'
    },
    quickReplies: [
      'Shukriya Bilal bhai! Payment Rs. 8,500 receive ho gayi hai. Aapka 3 hoodies ka order confirm ho gaya, aaj shaam tak TCS tracking bhej dunga 🙌',
      'Order confirmed! 2x Black (M) & 1x White (L) packed for Gulshan Block 4. Tracking link coming soon.'
    ],
    messages: [
      { id: 'm_bilal_1', dir: 'in', channel: 'whatsapp', time: '10:12 AM', type: 'text', text: 'Salam bhai, winter hoodies stock mein hain kya?' },
      { id: 'm_bilal_1b', dir: 'out', channel: 'whatsapp', time: '10:14 AM', type: 'text', text: 'Walaikum Assalam Bilal bhai! Ji bilkul Black aur White dono available hain (Rs. 2,850 each).' },
      { id: 'm_bilal_2', dir: 'in', channel: 'whatsapp', time: '12:51 PM', type: 'voice', duration: '0:19', transcript: '“Bhai 2 black hoodies medium aur 1 white large bhej do Gulshan Block 4, house 42-B. Payment abhi Easypaisa kar raha hun 8,500.”' },
      { id: 'm_bilal_3', dir: 'in', channel: 'whatsapp', time: '12:54 PM', type: 'receipt', provider: 'Easypaisa Transfer', amount: 'Rs. 8,500', ref: '#EP-98421', sender: 'Bilal Khan', verified: true },
      { id: 'm_bilal_4', dir: 'in', channel: 'telegram', time: '12:59 PM', type: 'text', text: 'Bhai WhatsApp pe receipt bhej di hai, confirm kar dein aur yahan tracking share kar dena 👍' }
    ]
  },
  {
    id: 'usman',
    name: 'Usman Builders',
    role: 'Corporate Bulk Client • Lahore',
    initials: 'UB',
    color: '#E11D48',
    assignedTo: 'Ahmed (Sales)',
    channels: ['messenger', 'whatsapp'],
    defaultChannel: 'messenger',
    lastTime: '14m ago',
    unread: 3,
    category: ['urgent', 'needs_reply', 'hot_lead'],
    tag: { text: 'Annoyed • High Value', type: 'rose' },
    dealValue: 'Rs. 1,45,000',
    mood: 'Frustrated (Waited 14h)',
    windowStatus: { open: false, label: 'WA 24h expired • Template' },
    aiLocked: false,
    summaryBullets: [
      { text: '50 custom embroidered staff jackets (Rs. 1,45,000) ka quote manga tha kal raat.', msgId: 'm_usman_1' },
      { text: '14 ghante se koi jawab nahi mila — customer tone frustrated ho rahi hai.', msgId: 'm_usman_2' },
      { text: 'WhatsApp 24h window expire hai, Messenger active hai.', msgId: 'm_usman_2' }
    ],
    extractedOrder: null,
    quickReplies: [
      'Usman sahab dil se maazrat delay ke liye! Aapke 50 custom jackets ka final bulk quote (Rs. 2,900/pc with logo embroidery) ready hai — abhi call par 2 min discuss kar lein?',
      'Apologies for the wait, Usman! Sending your bulk quote for 50 custom jackets right now with priority 5-day delivery.'
    ],
    messages: [
      { id: 'm_usman_1', dir: 'in', channel: 'whatsapp', time: 'Yesterday 9:20 PM', type: 'text', text: 'Humein apni site team ke liye 50 logo jackets chahiyein next week tak. Final bulk rate bata dein.' },
      { id: 'm_usman_note', dir: 'note', channel: 'internal', time: '12:48 PM', type: 'note', author: 'Ahmed (Sales)', text: 'Team Note: Factory confirmed 50 jackets ready in 5 days @ Rs. 2,900/pc. Please prioritize this reply!' },
      { id: 'm_usman_2', dir: 'in', channel: 'messenger', time: '12:46 PM', type: 'text', text: 'Hello? Kal se WhatsApp par message kiya hua hai koi reply hi nahi de raha. Agar bulk order nahi lete to bata dein kisi aur se banwa lein.' }
    ]
  },
  {
    id: 'sarah',
    name: 'Sarah Jenkins',
    role: 'Agency Partner • Dubai',
    initials: 'SJ',
    color: '#0EA5E9',
    assignedTo: 'Ahmed (Sales)',
    channels: ['email', 'whatsapp'],
    defaultChannel: 'email',
    lastTime: '32m ago',
    unread: 1,
    category: ['needs_reply', 'hot_lead'],
    tag: { text: 'Proposal Pending', type: 'amber' },
    dealValue: 'Rs. 1,25,000',
    mood: 'Interested & Professional',
    windowStatus: { open: true, label: 'Free reply: 19h left' },
    aiLocked: false,
    summaryBullets: [
      { text: 'Emailed brand merch deck for Q1 Dubai event (120 tote bags + hoodies).', msgId: 'm_sarah_1' },
      { text: 'Asked on WhatsApp if we can deliver to Dubai Marina by Dec 20.', msgId: 'm_sarah_2' },
      { text: 'You promised to send the revised PDF invoice today by 4 PM.', msgId: 'm_sarah_2' }
    ],
    extractedOrder: null,
    quickReplies: [
      'Hi Sarah! Yes, we can easily deliver to Dubai Marina by Dec 18 via DHL Express. Attaching the revised PDF invoice now!',
      'Just checked with our logistics team — Dec 20 delivery is 100% confirmed. Sending the final invoice in 10 minutes.'
    ],
    messages: [
      { id: 'm_sarah_1', dir: 'in', channel: 'email', time: '11:05 AM', type: 'text', text: 'Subject: Q1 Event Merch Quote — Hi team, loved the sample quality! Could you share the revised invoice for 120 custom units?' },
      { id: 'm_sarah_2', dir: 'in', channel: 'whatsapp', time: '12:28 PM', type: 'text', text: 'Hey! Quick check here — can these reach Dubai Marina before Dec 20?' }
    ]
  },
  {
    id: 'ayesha',
    name: 'Ayesha Malik',
    role: 'Instagram Boutique Lead',
    initials: 'AM',
    color: '#E1306C',
    assignedTo: 'Unassigned',
    channels: ['instagram', 'whatsapp'],
    defaultChannel: 'instagram',
    lastTime: '1h ago',
    unread: 1,
    category: ['hot_lead', 'needs_reply'],
    tag: { text: 'Hot Lead', type: 'indigo' },
    dealValue: 'Rs. 42,000',
    mood: 'Curious',
    windowStatus: { open: true, label: 'Free reply: 22h left' },
    aiLocked: false,
    summaryBullets: [
      { text: 'Replied to Winter Drop Reel asking wholesale pricing for 15 pieces.', msgId: 'm_ayesha_1' },
      { text: 'Requested color catalog PDF on Instagram DM.', msgId: 'm_ayesha_1' }
    ],
    extractedOrder: null,
    quickReplies: [
      'Hi Ayesha! 15+ pieces par hum flat 20% wholesale discount dete hain (Rs. 2,280/pc). Color catalog abhi bhej raha hun ✨',
      'Thanks for reaching out on our Reel! Sharing our wholesale catalog & fabric video right here.'
    ],
    messages: [
      { id: 'm_ayesha_1', dir: 'in', channel: 'instagram', time: '11:55 AM', type: 'text', text: 'Hi! Saw your winter hoodie reel 😍 Do you offer wholesale prices for 15 pieces? Please send the color catalog!' }
    ]
  },
  {
    id: 'devteam',
    name: 'Dev & Dispatch Team',
    role: 'Internal Group • 4 members',
    initials: 'DT',
    color: '#10B981',
    assignedTo: 'Rawish (Dispatch)',
    channels: ['telegram'],
    defaultChannel: 'telegram',
    lastTime: '2h ago',
    unread: 0,
    category: [],
    tag: { text: 'Internal', type: 'indigo' },
    dealValue: 'Team Ops',
    mood: 'Neutral',
    windowStatus: { open: true, label: 'Telegram Always Free' },
    aiLocked: false,
    summaryBullets: [
      { text: 'Rawish confirmed Shopify order webhook & dispatch sheet sync is live.', msgId: 'm_dev_1' },
      { text: 'Waiting for today afternoon courier manifest.', msgId: 'm_dev_1' }
    ],
    extractedOrder: null,
    quickReplies: [
      'Awesome Rawish! Bilal Khan ka 3-hoodie Karachi order bhi aaj ke dispatch batch mein add kar dena.',
      'Great work team! Deploying to production at 5 PM.'
    ],
    messages: [
      { id: 'm_dev_1', dir: 'in', channel: 'telegram', time: '10:40 AM', type: 'text', text: 'Rawish: Build ready hai aur Google Sheet order sync test pass ho gaya. Dispatch list ready ho to ping kar dein.' }
    ]
  }
];

let ORDERS = [
  {
    id: 'ORD-1043',
    contactId: 'new_zainab',
    customer: '+92 315 8840291 (New • Zainab Ali)',
    channel: 'whatsapp',
    source: '🆕 New Customer • Auto-Bill',
    items: '2kg Aata, 1kg Basmati Chawal, 1L Dalda Oil',
    city: 'Flat 12-C, Clifton Block 5, Karachi',
    amount: 'Rs. 1,140',
    numericAmount: 1140,
    payment: 'First Delivery (Auto-Saves Profile)',
    status: 'New'
  },
  {
    id: 'ORD-1042',
    contactId: 'bilal',
    customer: 'Bilal Khan',
    channel: 'whatsapp',
    source: '🎙️ Voice Note + Receipt',
    items: '2x Black Hoodie (M), 1x White Hoodie (L)',
    city: 'Karachi (Gulshan Block 4)',
    amount: 'Rs. 8,500',
    payment: 'Verified • Easypaisa #EP-98421',
    status: 'New'
  },
  {
    id: 'ORD-1041',
    contactId: 'sarah',
    customer: 'Sarah Jenkins',
    channel: 'email',
    source: '📧 Email + WhatsApp',
    items: '120x Event Merch Tote + Hoodies',
    city: 'Dubai Marina (DHL)',
    amount: 'Rs. 1,25,000',
    payment: 'Invoice Pending',
    status: 'Confirmed'
  },
  {
    id: 'ORD-1040',
    contactId: 'ayesha',
    customer: 'Ayesha Malik',
    channel: 'instagram',
    source: '📸 IG Reel DM',
    items: '15x Wholesale Winter Hoodies',
    city: 'Islamabad (COD)',
    amount: 'Rs. 34,200',
    payment: 'Cash on Delivery',
    status: 'Dispatched'
  }
];

let FOLLOWUP_DECK = [
  {
    id: 'fu_1',
    contactId: 'usman',
    name: 'Usman Builders',
    channel: 'messenger',
    dealValue: 'Rs. 1,45,000',
    context: 'Frustrated after 14h silence on 50 custom logo jackets bulk quote. High risk of losing deal.',
    draft: 'Usman sahab dil se maazrat delay ke liye! Aapke 50 custom embroidered jackets ka special bulk rate Rs. 2,900/pc (5-day priority delivery) ready hai. Kya main sample video abhi share kar dun?'
  },
  {
    id: 'fu_2',
    contactId: 'sarah',
    name: 'Sarah Jenkins',
    channel: 'whatsapp',
    dealValue: 'Rs. 1,25,000',
    context: 'Waiting for confirmation on Dec 20 Dubai Marina delivery + revised PDF invoice.',
    draft: 'Hi Sarah! Confirmed with DHL Express — your 120 units will arrive at Dubai Marina by Dec 18. Sending the revised PDF invoice to your email in the next 5 minutes!'
  },
  {
    id: 'fu_3',
    contactId: 'ayesha',
    name: 'Ayesha Malik',
    channel: 'instagram',
    dealValue: 'Rs. 42,000',
    context: 'Asked for 15-piece wholesale hoodie pricing after watching your Reel 1 hour ago.',
    draft: 'Hi Ayesha! Thanks for loving the Winter Drop ✨ 15 pieces par 20% wholesale rate (Rs. 2,280/pc) mil jayega. Catalog bhej raha hun — konse colors pasand aaye?'
  },
  {
    id: 'fu_4',
    contactId: 'bilal',
    name: 'Bilal Khan',
    channel: 'whatsapp',
    dealValue: 'Rs. 8,500',
    context: 'Already paid Rs. 8,500 via Easypaisa & sent voice-note address. Waiting for order confirmation.',
    draft: 'Shukriya Bilal bhai! Rs. 8,500 receive ho gaye. Aapka order (2x Black M, 1x White L) Gulshan Block 4 ke liye confirm ho gaya — shaam tak tracking Telegram pe share kar dunga!'
  }
];

const PROMISES = {
  mine: [
    { id: 'p1', contactId: 'sarah', msgId: 'm_sarah_2', channel: 'email', text: 'Send revised PDF invoice (120 units) to Sarah Jenkins', due: 'Due Today 4:00 PM', status: 'amber' },
    { id: 'p2', contactId: 'bilal', msgId: 'm_bilal_4', channel: 'telegram', text: 'Share TCS delivery tracking link with Bilal Khan', due: 'Due Today 6:00 PM', status: 'indigo' },
    { id: 'p3', contactId: 'usman', msgId: 'm_usman_1', channel: 'whatsapp', text: 'Send 50-jacket corporate quote to Usman Builders', due: 'Overdue by 14h', status: 'rose' }
  ],
  theirs: [
    { id: 'p4', contactId: 'bilal', msgId: 'm_bilal_3', channel: 'whatsapp', text: 'Bilal promised Rs. 8,500 Easypaisa transfer', due: 'Completed • Verified', status: 'emerald' },
    { id: 'p5', contactId: 'devteam', msgId: 'm_dev_1', channel: 'telegram', text: 'Rawish promised Shopify + Sheet sync build', due: 'Completed Today', status: 'emerald' }
  ]
};

let AI_RULES = [
  { id: 'r1', text: 'Agar koi raat 10 baje ke baad message kare to politely bol do subah 9 baje team reply karegi, lekin "urgent" ya "payment" bole to mujhy alert bhejo.', trigger: 'After-hours + Urgent escalation', enabled: true },
  { id: 'r2', text: 'Jab koi WhatsApp ya Telegram par voice note + payment receipt bheje, to automatically Order Card bana kar amount verify karo.', trigger: 'Voice + Receipt Auto-Order', enabled: true },
  { id: 'r3', text: 'If a customer asks for wholesale / 10+ pieces on Instagram or WhatsApp, quote 20% bulk discount (Rs. 2,280/pc) and tag as Hot Lead.', trigger: 'Wholesale Pricing & Tagging', enabled: true },
  { id: 'r4', text: 'Agar kisi high-value lead ko 4 ghante se reply na mile, to mere Today dashboard par "Money at Risk" red alert dikhao.', trigger: 'SLA & Lost-Deal Protection', enabled: true }
];

let KNOWLEDGE_DOCS = [
  { id: 'k1', title: 'Winter 2026 Price List.pdf', meta: '24 products • Synced', icon: '📄' },
  { id: 'k2', title: 'urbanthread.pk (Website)', meta: 'Auto-crawled • FAQ + Returns', icon: '🌐' },
  { id: 'k3', title: 'Shipping & COD Policy (Urdu/EN)', meta: 'Karachi/Lahore/Dubai rules', icon: '🚚' }
];

// ============================================================================
// Dukan / Store Mode — Udhaar Khata (Credit Ledger) Seed Data
// ============================================================================
let UDHAAR_KHATA = [
  {
    id: 'uk_1',
    name: 'Tariq Mahmood',
    phone: '+92 321 4481920',
    address: 'House 14, Street 3, Johar',
    balance: 12400,
    limit: 10000,
    daysPending: 32,
    lastItems: '10kg Aata, 2L Dalda Oil, 3kg Chini, Tea Pack',
    lastNote: 'Voice note rashan order (Nov 8)',
    channel: 'whatsapp'
  },
  {
    id: 'uk_2',
    name: 'Haji Aslam (Tea & Bakery)',
    phone: '+92 300 2291844',
    address: 'Main Market Corner Shop',
    balance: 18500,
    limit: 25000,
    daysPending: 19,
    lastItems: '25kg Sugar Sack, 6 Cartons Milk, Ghee Tin',
    lastNote: 'Weekly wholesale supply',
    channel: 'whatsapp'
  },
  {
    id: 'uk_3',
    name: 'Dr. Kamran Clinic',
    phone: '+92 333 9182736',
    address: 'Block 4 Commercial',
    balance: 8900,
    limit: 15000,
    daysPending: 11,
    lastItems: 'Mineral Water Cases (8x), Tissue Boxes, Tea',
    lastNote: 'Monthly clinic account',
    channel: 'whatsapp'
  },
  {
    id: 'uk_4',
    name: 'Sadia Aunty',
    phone: '+92 345 7712098',
    address: 'Flat 204, Al-Rehman Heights',
    balance: 4750,
    limit: 8000,
    daysPending: 3,
    lastItems: '2kg Basmati Rice, 1kg Daal Masoor, Surf, Milk',
    lastNote: 'WhatsApp voice note order',
    channel: 'whatsapp'
  },
  {
    id: 'uk_5',
    name: 'Bilal Khan',
    phone: '+92 301 8821044',
    address: 'House 42-B, Gulshan Block 4',
    balance: 4200,
    limit: 10000,
    daysPending: 5,
    lastItems: 'Previous Winter Sweatshirt Balance',
    lastNote: 'Regular repeat customer',
    channel: 'whatsapp'
  }
];

let KHATA_RECEIVED_TODAY = 14500;

// Shop Rate List (Photo/PDF uploaded + 2-second voice updatable!)
let STORE_RATE_LIST = [
  { key: ['aata', 'ata', 'flour', 'آٹا'], name: 'Chakki Aata (1 kg)', unit: 'kg', price: 130 },
  { key: ['chawal', 'rice', 'basmati', 'چاول'], name: 'Basmati Chawal (1 kg)', unit: 'kg', price: 340 },
  { key: ['chini', 'sugar', 'cheeni', 'چینی'], name: 'White Chini (1 kg)', unit: 'kg', price: 155 },
  { key: ['oil', 'dalda', 'ghee', 'تیل'], name: 'Dalda Cooking Oil (1 L)', unit: 'L', price: 540 },
  { key: ['daal', 'dal', 'masoor', 'دال'], name: 'Daal Masoor (1 kg)', unit: 'kg', price: 310 },
  { key: ['milk', 'doodh', 'دودھ'], name: 'Fresh Milk (1 L)', unit: 'L', price: 220 },
  { key: ['tea', 'chai', 'patti', 'چائے'], name: 'Tapal Tea Pack (190g)', unit: 'pack', price: 480 },
  { key: ['hoodie', 'hoodies'], name: 'Winter Fleece Hoodie', unit: 'pc', price: 2850 }
];


