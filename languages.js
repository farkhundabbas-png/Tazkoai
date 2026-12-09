// ============================================================================
// RelayAI — 25-Language Multilingual AI Pack (Briefing + Drafts + Auto-Translate)
// ============================================================================

const LANGUAGES = [
  { code: 'ur', label: 'Roman Urdu', native: 'Roman Urdu', flag: '🇵🇰', rtl: false },
  { code: 'en', label: 'English', native: 'English', flag: '🇺🇸', rtl: false },
  { code: 'urdu_script', label: 'Urdu', native: 'اردو', flag: '🇵🇰', rtl: true },
  { code: 'ar', label: 'Arabic', native: 'العربية', flag: '🇦🇪', rtl: true },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', flag: '🇮🇳', rtl: false },
  { code: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', flag: '🇮🇳', rtl: false },
  { code: 'ps', label: 'Pashto', native: 'پښتو', flag: '🇦🇫', rtl: true },
  { code: 'fa', label: 'Persian', native: 'فارسی', flag: '🇮🇷', rtl: true },
  { code: 'bn', label: 'Bengali', native: 'বাংলা', flag: '🇧🇩', rtl: false },
  { code: 'tr', label: 'Turkish', native: 'Türkçe', flag: '🇹🇷', rtl: false },
  { code: 'es', label: 'Spanish', native: 'Español', flag: '🇪🇸', rtl: false },
  { code: 'fr', label: 'French', native: 'Français', flag: '🇫🇷', rtl: false },
  { code: 'de', label: 'German', native: 'Deutsch', flag: '🇩🇪', rtl: false },
  { code: 'pt', label: 'Portuguese', native: 'Português', flag: '🇧🇷', rtl: false },
  { code: 'it', label: 'Italian', native: 'Italiano', flag: '🇮🇹', rtl: false },
  { code: 'ru', label: 'Russian', native: 'Русский', flag: '🇷🇺', rtl: false },
  { code: 'zh', label: 'Chinese', native: '中文', flag: '🇨🇳', rtl: false },
  { code: 'ja', label: 'Japanese', native: '日本語', flag: '🇯🇵', rtl: false },
  { code: 'ko', label: 'Korean', native: '한국어', flag: '🇰🇷', rtl: false },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia', flag: '🇮🇩', rtl: false },
  { code: 'ms', label: 'Malay', native: 'Bahasa Melayu', flag: '🇲🇾', rtl: false },
  { code: 'nl', label: 'Dutch', native: 'Nederlands', flag: '🇳🇱', rtl: false },
  { code: 'pl', label: 'Polish', native: 'Polski', flag: '🇵🇱', rtl: false },
  { code: 'vi', label: 'Vietnamese', native: 'Tiếng Việt', flag: '🇻🇳', rtl: false },
  { code: 'th', label: 'Thai', native: 'ไทย', flag: '🇹🇭', rtl: false }
];

const LANG_PACKS = {
  ur: {
    greeting: 'Good Afternoon 👋',
    heroSub: 'Aapke <strong>5 messaging apps</strong> sirf 4 priorities mein — zero inbox overwhelm.',
    meta: '📊 Subah se <strong>28 messages</strong> aaye (5 apps) — AI ne <strong>21 casual chats</strong> filter kar diye. Sirf <strong>4 zaroori items</strong>:',
    headers: ['Status', 'Contact & App', 'Kya Hua (AI Summary)', 'Value', 'Action'],
    statuses: ['🔴 Frustrated', '🟢 Paid • Ready', '🟡 Due 4 PM', '🟣 Hot Lead'],
    summaries: [
      '14 ghante se 50 custom jackets quote ka wait — pehle reply karein',
      'Voice note order (3 hoodies) + Easypaisa Rs. 8,500 verified',
      'Dubai Marina Dec 20 delivery + revised PDF invoice pending',
      'Winter Reel par 15 hoodies ka wholesale discount rate manga'
    ],
    actions: ['Reply →', 'Confirm →', 'Open →', 'Quote →'],
    aiDraft: name => `Salam ${name} bhai! Aapka message mil gaya hai, abhi details aur final update share kar raha hun 🙌`,
    askSummaryTitle: '✨ Combined Cross-Platform Summary (Roman Urdu):',
    ruleReply: 'Ji bilkul! 10+ pieces par 20% wholesale discount (Rs. 2,280/pc) milta hai — catalog bhej raha hun ✨',
    inlineTranslation: '🌐 [Roman Urdu]: "Bhai mujhy 50 logo jackets ka final rate aur delivery time bata dein."'
  },
  en: {
    greeting: 'Good Afternoon 👋',
    heroSub: 'Your <strong>5 messaging apps</strong> distilled into 4 clear priorities — zero noise.',
    meta: '📊 <strong>28 messages</strong> received across 5 apps — AI filtered out <strong>21 low-priority chats</strong>. <strong>4 items</strong> need attention:',
    headers: ['Status', 'Contact & App', 'Summary (What Happened)', 'Value', 'Action'],
    statuses: ['🔴 Frustrated', '🟢 Paid • Ready', '🟡 Due 4 PM', '🟣 Hot Lead'],
    summaries: [
      'Waited 14h for 50 custom logo jackets bulk quote — reply first',
      'Voice-note order (3 hoodies) + verified Easypaisa Rs. 8,500 receipt',
      'Requested Dubai Marina Dec 20 confirmation & revised invoice',
      'Asked for 15-piece wholesale hoodie pricing via Winter Reel DM'
    ],
    actions: ['Reply →', 'Confirm →', 'Open →', 'Quote →'],
    aiDraft: name => `Hi ${name}! Thanks for reaching out — we have reviewed your request and are sharing the complete details right now.`,
    askSummaryTitle: '✨ Combined Cross-Platform Summary (English):',
    ruleReply: 'For 10+ pieces we offer a flat 20% wholesale discount (Rs. 2,280/pc). Tagging as Hot Lead & attaching catalog!',
    inlineTranslation: '🌐 [English]: "Please share the final bulk quote and delivery timeline for 50 custom logo jackets."'
  },
  urdu_script: {
    greeting: 'خوش آمدید 👋',
    heroSub: 'آپ کی <strong>5 میسجنگ ایپس</strong> صرف 4 اہم ترجیحات میں — کوئی شور نہیں۔',
    meta: '📊 صبح سے <strong>5 ایپس پر 28 پیغامات</strong> آئے — AI نے <strong>21 عام پیغامات</strong> فلٹر کر دیے۔ صرف <strong>4 اہم کام</strong>:',
    headers: ['صورتحال', 'کسٹمر اور ایپ', 'خلاصہ (AI Summary)', 'مالیت', 'ایکشن'],
    statuses: ['🔴 ناراض کلائنٹ', '🟢 ادائیگی مکمل', '🟡 آج 4 بجے', '🟣 ہول سیل لیڈ'],
    summaries: [
      '14 گھنٹے سے 50 جیکٹس کے ریٹ کا انتظار — فوری جواب دیں',
      'وائس نوٹ پر 3 ہڈیز آرڈر + ایزی پیسہ 8,500 تصدیق شدہ',
      'دبئی ڈلیوری کنفرمیشن اور نظر ثانی شدہ انوائس باقی ہے',
      'انسٹاگرام ریل پر 15 ہڈیز کا ہول سیل ریٹ مانگا ہے'
    ],
    actions: ['جواب دیں ←', 'کنفرم ←', 'کھولیں ←', 'ریٹ بھیجیں ←'],
    aiDraft: name => `السلام علیکم ${name} صاحب! آپ کا پیغام موصول ہو گیا ہے، ہم ابھی تمام تفصیلات اور حتمی اپ ڈیٹ شیئر کر رہے ہیں 🙌`,
    askSummaryTitle: '✨ تمام ایپس کا مشترکہ خلاصہ (اردو):',
    ruleReply: 'جی بالکل! 10 سے زیادہ پیسز پر 20% ہول سیل ڈسکاؤنٹ دستیاب ہے۔ کیٹلاگ ابھی بھیجا جا رہا ہے ✨',
    inlineTranslation: '🌐 [اردو ترجمہ]: "براہ کرم 50 کسٹم لوگو جیکٹس کا حتمی ریٹ اور ڈلیوری ٹائم بتا دیں۔"'
  },
  ar: {
    greeting: 'مساء الخير 👋',
    heroSub: 'تم تلخيص <strong>5 تطبيقات مراسلة</strong> في 4 أولويات واضحة — بدون فوضى.',
    meta: '📊 وصلت <strong>28 رسالة</strong> عبر 5 تطبيقات — قام الذكاء الاصطناعي بتصفية <strong>21 رسالة عادية</strong>. أهم <strong>4 أولويات</strong>:',
    headers: ['الحالة', 'العميل والتطبيق', 'الملخص الذكي', 'القيمة', 'إجراء'],
    statuses: ['🔴 عميل مستاء', '🟢 تم الدفع', '🟡 مستحق 4 م', '🟣 عميل محتمل'],
    summaries: [
      'ينتظر عرض سعر 50 سترة منذ 14 ساعة — الرد فوراً',
      'طلب صوتي (3 هوديز) + تم التحقق من إيصال الدفع',
      'تنتظر الفاتورة المعدلة وتأكيد التوصيل إلى دبي مارينا',
      'استفسار عن أسعار الجملة لـ 15 قطعة عبر إنستغرام'
    ],
    actions: ['رد ←', 'تأكيد ←', 'فتح ←', 'عرض ←'],
    aiDraft: name => `مرحباً ${name}! تم استلام رسالتك بنجاح، ونقوم الآن بمشاركة كافة التفاصيل وتأكيد الطلب معك فوراً ✨`,
    askSummaryTitle: '✨ الملخص الموحد لجميع التطبيقات (العربية):',
    ruleReply: 'نقدم خصم جملة 20% للطلبات أكثر من 10 قطع. جاري إرسال الكتالوج وتصنيف العميل كمهم ✨',
    inlineTranslation: '🌐 [ترجمة عربية]: "يرجى مشاركة السعر النهائي وموعد التسليم لـ 50 سترة بشعار مخصص."'
  },
  hi: {
    greeting: 'नमस्ते 👋',
    heroSub: 'आपके <strong>5 मैसेजिंग ऐप्स</strong> सिर्फ 4 ज़रूरी कामों में — बिना किसी शोर के।',
    meta: '📊 सुबह से <strong>28 मैसेज</strong> आए (5 ऐप्स) — AI ने <strong>21 सामान्य चैट्स</strong> फ़िल्टर कर दीं। <strong>4 ज़रूरी आइटम</strong>:',
    headers: ['स्थिति', 'ग्राहक और ऐप', 'सारांश (AI Summary)', 'राशि', 'एक्शन'],
    statuses: ['🔴 नाराज़ ग्राहक', '🟢 भुगतान सफल', '🟡 शाम 4 बजे', '🟣 हॉट लीड'],
    summaries: [
      '14 घंटे से 50 कस्टम जैकेट के कोट का इंतज़ार — तुरंत जवाब दें',
      'वॉइस नोट ऑर्डर (3 हुडी) + Rs. 8,500 रसीद वेरिफ़ाइड',
      'दुबई मरीना डिलीवरी और नया PDF इनवॉइस पेंडिंग है',
      'इंस्टाग्राम रील पर 15 हुडी का होलसेल रेट पूछा है'
    ],
    actions: ['जवाब दें →', 'कन्फर्म →', 'खोलें →', 'रेट भेजें →'],
    aiDraft: name => `नमस्ते ${name} जी! आपका मैसेज मिल गया है, हम अभी पूरी जानकारी और अपडेट शेयर कर रहे हैं 🙏`,
    askSummaryTitle: '✨ सभी ऐप्स का AI सारांश (हिन्दी):',
    ruleReply: 'जी हाँ! 10+ पीस पर 20% होलसेल डिस्काउंट मिलता है। कैटलॉग अभी भेज रहे हैं ✨',
    inlineTranslation: '🌐 [हिन्दी अनुवाद]: "कृपया 50 कस्टम लोगो जैकेट का फाइनल रेट और डिलीवरी समय बताएं।"'
  },
  pa: {
    greeting: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ 👋',
    heroSub: 'ਤੁਹਾਡੀਆਂ <strong>5 ਮੈਸੇਜਿੰਗ ਐਪਸ</strong> ਸਿਰਫ਼ 4 ਜ਼ਰੂਰੀ ਕੰਮਾਂ ਵਿੱਚ।',
    meta: '📊 ਸਵੇਰ ਤੋਂ <strong>28 ਸੁਨੇਹੇ</strong> ਆਏ — AI ਨੇ <strong>21 ਆਮ ਚੈਟਾਂ</strong> ਫਿਲਟਰ ਕਰ ਦਿੱਤੀਆਂ। <strong>4 ਜ਼ਰੂਰੀ ਕੰਮ</strong>:',
    headers: ['ਸਥਿਤੀ', 'ਗਾਹਕ ਅਤੇ ਐਪ', 'ਸੰਖੇਪ (AI Summary)', 'ਰਕਮ', 'ਕਾਰਵਾਈ'],
    statuses: ['🔴 ਨਾਰਾਜ਼ ਗਾਹਕ', '🟢 ਭੁਗਤਾਨ ਪੂਰਾ', '🟡 ਸ਼ਾਮ 4 ਵਜੇ', '🟣 ਨਵੀਂ ਲੀਡ'],
    summaries: [
      '14 ਘੰਟਿਆਂ ਤੋਂ 50 ਜੈਕਟਾਂ ਦੇ ਰੇਟ ਦੀ ਉਡੀਕ — ਤੁਰੰਤ ਜਵਾਬ ਦਿਓ',
      'ਵੌਇਸ ਨੋਟ ਆਰਡਰ (3 ਹੁੱਡੀਆਂ) + Rs. 8,500 ਪੇਮੈਂਟ ਵੈਰੀਫਾਈਡ',
      'ਦੁਬਈ ਡਿਲੀਵਰੀ ਅਤੇ ਨਵਾਂ ਇਨਵੌਇਸ ਬਾਕੀ ਹੈ',
      'ਇੰਸਟਾਗ੍ਰਾਮ ਤੇ 15 ਹੁੱਡੀਆਂ ਦਾ ਹੋਲਸੇਲ ਰੇਟ ਪੁੱਛਿਆ'
    ],
    actions: ['ਜਵਾਬ ਦਿਓ →', 'ਕਨਫਰਮ →', 'ਖੋਲ੍ਹੋ →', 'ਰੇਟ ਭੇਜੋ →'],
    aiDraft: name => `ਸਤ ਸ੍ਰੀ ਅਕਾਲ ${name} ਜੀ! ਤੁਹਾਡਾ ਸੁਨੇਹਾ ਮਿਲ ਗਿਆ ਹੈ, ਅਸੀਂ ਹੁਣੇ ਪੂਰੀ ਜਾਣਕਾਰੀ ਭੇਜ ਰਹੇ ਹਾਂ 🙌`,
    askSummaryTitle: '✨ ਸਾਰੀਆਂ ਐਪਸ ਦਾ ਸਾਂਝਾ ਸਾਰ (ਪੰਜਾਬੀ):',
    ruleReply: 'ਹਾਂ ਜੀ! 10+ ਪੀਸ ਤੇ 20% ਹੋਲਸੇਲ ਛੋਟ ਮਿਲਦੀ ਹੈ। ਕੈਟਾਲਾਗ ਹੁਣੇ ਭੇਜ ਰਹੇ ਹਾਂ ✨',
    inlineTranslation: '🌐 [ਪੰਜਾਬੀ ਅਨੁਵਾਦ]: "ਕਿਰਪਾ ਕਰਕੇ 50 ਕਸਟਮ ਜੈਕਟਾਂ ਦਾ ਫਾਈਨਲ ਰੇਟ ਦੱਸੋ।"'
  },
  ps: {
    greeting: 'ستړي مه شئ 👋',
    heroSub: 'ستاسو <strong>5 پیغام رسونې ایپس</strong> یوازې 4 مهمو کارونو ته راټول شوي.',
    meta: '📊 له سهار راهیسې <strong>28 پیغامونه</strong> راغلي — AI <strong>21 عادي چټونه</strong> فلټر کړل. <strong>4 مهم کارونه</strong>:',
    headers: ['حالت', 'پیرودونکی او ایپ', 'لنډیز (AI)', 'ارزښت', 'عمل'],
    statuses: ['🔴 ناراضه پیرودونکی', '🟢 تادیه شوې', '🟡 نن ۴ بجې', '🟣 نوی لیډ'],
    summaries: [
      'له 14 ساعتونو راهیسې د 50 جاکټونو نرخ ته انتظار — سمدستي ځواب ورکړئ',
      'غږیز پیغام آرډر (3 هوډیز) + 8,500 روپۍ تایید شوې',
      'دوبۍ ته د لیږلو تایید او نوی انوائس پاتې دی',
      'په انسټاګرام کې د 15 هوډیز عمده نرخ غوښتی'
    ],
    actions: ['ځواب ←', 'تایید ←', 'خلاص ←', 'نرخ ←'],
    aiDraft: name => `سلام ${name} صیب! ستاسو پیغام ترلاسه شو، همدا اوس بشپړ معلومات درته لیږم 🙌`,
    askSummaryTitle: '✨ د ټولو ایپس ګډ لنډیز (پښتو):',
    ruleReply: 'هو! د 10+ دانو لپاره 20% عمده تخفیف شتون لري. کټالوګ درته لیږو ✨',
    inlineTranslation: '🌐 [پښتو ژباړه]: "مهرباني وکړئ د 50 لوګو جاکټونو وروستی نرخ راته ووایاست."'
  },
  fa: {
    greeting: 'عصر بخیر 👋',
    heroSub: '<strong>5 پیام‌رسان</strong> شما در 4 اولویت شفاف خلاصه شدند.',
    meta: '📊 <strong>28 پیام</strong> دریافت شد — هوش مصنوعی <strong>21 پیام عادی</strong> را فیلتر کرد. <strong>4 مورد مهم</strong>:',
    headers: ['وضعیت', 'مشتری و پیام‌رسان', 'خلاصه هوشمند', 'مبلغ', 'اقدام'],
    statuses: ['🔴 مشتری ناراضی', '🟢 پرداخت تایید شد', '🟡 تا ساعت ۴', '🟣 سرنخ داغ'],
    summaries: [
      '14 ساعت منتظر قیمت 50 ژاکت سفارشی — اولویت اول پاسخ',
      'سفارش صوتی (3 هودی) + رسید پرداخت تایید شده',
      'منتظر فاکتور اصلاح‌شده و تایید ارسال به دبی',
      'درخواست قیمت عمده 15 هودی از اینستاگرام'
    ],
    actions: ['پاسخ ←', 'تایید ←', 'باز کردن ←', 'ارسال قیمت ←'],
    aiDraft: name => `سلام ${name} عزیز! پیام شما دریافت شد، همین الان جزئیات کامل و قیمت نهایی را ارسال می‌کنیم ✨`,
    askSummaryTitle: '✨ خلاصه یکپارچه همه پیام‌رسان‌ها (فارسی):',
    ruleReply: 'برای سفارش بالای ۱۰ عدد ۲۰٪ تخفیف عمده ارائه می‌دهیم. کاتالوگ ارسال شد ✨',
    inlineTranslation: '🌐 [ترجمه فارسی]: "لطفاً قیمت نهایی و زمان تحویل ۵۰ ژاکت با لوگو را ارسال کنید."'
  },
  bn: {
    greeting: 'শুভ অপরাহ্ণ 👋',
    heroSub: 'আপনার <strong>৫টি মেসেজিং অ্যাপ</strong> মাত্র ৪টি জরুরি কাজে সাজানো।',
    meta: '📊 সকাল থেকে <strong>২৮টি মেসেজ</strong> এসেছে — AI <strong>২১টি সাধারণ চ্যাট</strong> ফিল্টার করেছে। <strong>৪টি জরুরি কাজ</strong>:',
    headers: ['অবস্থা', 'ক্লায়েন্ট ও অ্যাপ', 'AI সারাংশ', 'মূল্য', 'অ্যাকশন'],
    statuses: ['🔴 অসন্তুষ্ট ক্লায়েন্ট', '🟢 পেমেন্ট সফল', '🟡 বিকাল ৪টা', '🟣 হট লিড'],
    summaries: [
      '১৪ ঘণ্টা ধরে ৫০টি জ্যাকেটের কোটেশনের অপেক্ষায় — আগে উত্তর দিন',
      'ভয়েস নোট অর্ডার (৩টি হুডি) + পেমেন্ট রসিদ যাচাইকৃত',
      'দুবাই ডেলিভারি নিশ্চিতকরণ ও নতুন ইনভয়েস বাকি',
      'ইনস্টাগ্রামে ১৫টি হুডির পাইকারি দাম জানতে চেয়েছে'
    ],
    actions: ['উত্তর দিন →', 'কনফার্ম →', 'খুলুন →', 'দাম পাঠান →'],
    aiDraft: name => `আসসালামু আলাইকুম ${name}! আপনার মেসেজ পেয়েছি, এখনই বিস্তারিত তথ্য শেয়ার করছি 🙌`,
    askSummaryTitle: '✨ সব অ্যাপের সমন্বিত সারাংশ (বাংলা):',
    ruleReply: '১০+ পিসে ২০% হোলসেল ডিসকাউন্ট পাওয়া যায়। ক্যাটালগ এখনই পাঠাচ্ছি ✨',
    inlineTranslation: '🌐 [বাংলা অনুবাদ]: "অনুগ্রহ করে ৫০টি কাস্টম জ্যাকেটের চূড়ান্ত দাম ও ডেলিভারি সময় জানান।"'
  },
  tr: {
    greeting: 'İyi Günler 👋',
    heroSub: '<strong>5 mesajlaşma uygulamanız</strong> sadece 4 net önceliğe indirildi.',
    meta: '📊 5 uygulamadan <strong>28 mesaj</strong> geldi — YZ <strong>21 düşük öncelikli sohbeti</strong> filtreledi. <strong>4 öncelik</strong>:',
    headers: ['Durum', 'Müşteri & Uygulama', 'YZ Özeti', 'Tutar', 'İşlem'],
    statuses: ['🔴 Memnuniyetsiz', '🟢 Ödendi • Hazır', '🟡 16:00 Son', '🟣 Sıcak Fırsat'],
    summaries: [
      '50 özel logolu ceket teklifi için 14 saattir bekliyor — acil yanıtlayın',
      'Sesli mesaj siparişi (3 hoodie) + ödeme dekontu doğrulandı',
      'Dubai Marina 20 Aralık teslimat onayı ve güncel fatura bekleniyor',
      'Instagram Reels üzerinden 15 adet toptan hoodie fiyatı sordu'
    ],
    actions: ['Yanıtla →', 'Onayla →', 'Aç →', 'Teklif →'],
    aiDraft: name => `Merhaba ${name}! Mesajınız için teşekkürler, talebinizi inceledik ve tüm detayları hemen paylaşıyoruz ✨`,
    askSummaryTitle: '✨ Tüm Kanallar Birleşik Özet (Türkçe):',
    ruleReply: '10+ adet siparişlerde %20 toptan indirim sunuyoruz. Katalog şimdi gönderiliyor ✨',
    inlineTranslation: '🌐 [Türkçe Çeviri]: "Lütfen 50 adet logolu ceket için son toplu fiyatı ve teslimat süresini paylaşın."'
  },
  es: {
    greeting: 'Buenas Tardes 👋',
    heroSub: 'Tus <strong>5 apps de mensajería</strong> resumidas en 4 prioridades claras.',
    meta: '📊 <strong>28 mensajes</strong> recibidos en 5 apps — la IA filtró <strong>21 chats casuales</strong>. <strong>4 prioridades</strong>:',
    headers: ['Estado', 'Contacto y App', 'Resumen IA', 'Valor', 'Acción'],
    statuses: ['🔴 Frustrado', '🟢 Pagado • Listo', '🟡 Vence 4 PM', '🟣 Lead Caliente'],
    summaries: [
      'Esperando 14h por cotización de 50 chaquetas personalizadas — responder primero',
      'Pedido por nota de voz (3 sudaderas) + recibo de pago verificado',
      'Espera confirmación de entrega en Dubái y factura PDF revisada',
      'Consultó precio mayorista por 15 sudaderas desde Instagram Reel'
    ],
    actions: ['Responder →', 'Confirmar →', 'Abrir →', 'Cotizar →'],
    aiDraft: name => `¡Hola ${name}! Gracias por escribirnos — ya revisamos tu solicitud y te enviamos los detalles ahora mismo ✨`,
    askSummaryTitle: '✨ Resumen Unificado Multi-App (Español):',
    ruleReply: 'Ofrecemos 20% de descuento mayorista en pedidos de 10+ unidades. ¡Enviando catálogo ahora! ✨',
    inlineTranslation: '🌐 [Español]: "Por favor comparte el precio final por volumen y fecha de entrega para 50 chaquetas."'
  },
  fr: {
    greeting: 'Bonjour 👋',
    heroSub: 'Vos <strong>5 applis de messagerie</strong> résumées en 4 priorités claires.',
    meta: '📊 <strong>28 messages</strong> reçus sur 5 applis — l’IA a filtré <strong>21 discussions secondaires</strong>. <strong>4 priorités</strong> :',
    headers: ['Statut', 'Contact & Appli', 'Résumé IA', 'Montant', 'Action'],
    statuses: ['🔴 Frustré', '🟢 Payé • Prêt', '🟡 Échéance 16h', '🟣 Prospect Chaud'],
    summaries: [
      'Attend depuis 14h un devis pour 50 vestes personnalisées — répondre en priorité',
      'Commande par note vocale (3 sweats) + reçu de paiement vérifié',
      'Attend la confirmation de livraison à Dubaï et la facture révisée',
      'Demande de tarif grossiste pour 15 sweats via Instagram Reel'
    ],
    actions: ['Répondre →', 'Confirmer →', 'Ouvrir →', 'Devis →'],
    aiDraft: name => `Bonjour ${name} ! Merci pour votre message — nous préparons les détails complets et vous les envoyons immédiatement ✨`,
    askSummaryTitle: '✨ Synthèse Multi-Canaux (Français) :',
    ruleReply: 'Nous offrons 20 % de remise grossiste dès 10 pièces. Catalogue envoyé ! ✨',
    inlineTranslation: '🌐 [Français] : « Merci de partager le tarif final et le délai pour 50 vestes brodées. »'
  },
  de: {
    greeting: 'Guten Tag 👋',
    heroSub: 'Ihre <strong>5 Messaging-Apps</strong> auf 4 klare Prioritäten reduziert.',
    meta: '📊 <strong>28 Nachrichten</strong> aus 5 Apps — KI hat <strong>21 unwichtige Chats</strong> gefiltert. <strong>4 Prioritäten</strong>:',
    headers: ['Status', 'Kontakt & App', 'KI-Zusammenfassung', 'Wert', 'Aktion'],
    statuses: ['🔴 Frustriert', '🟢 Bezahlt • Bereit', '🟡 Fällig 16 Uhr', '🟣 Hot Lead'],
    summaries: [
      'Wartet seit 14 Std. auf Angebot für 50 Firmenjacken — zuerst antworten',
      'Sprachnachricht-Bestellung (3 Hoodies) + Zahlungsbeleg geprüft',
      'Wartet auf Dubai-Lieferbestätigung & aktualisierte PDF-Rechnung',
      'Großhandelspreis für 15 Hoodies per Instagram Reel angefragt'
    ],
    actions: ['Antworten →', 'Bestätigen →', 'Öffnen →', 'Angebot →'],
    aiDraft: name => `Hallo ${name}! Vielen Dank für Ihre Nachricht — wir senden Ihnen sofort alle Details und das Update ✨`,
    askSummaryTitle: '✨ Plattformübergreifende KI-Übersicht (Deutsch):',
    ruleReply: 'Ab 10 Stück bieten wir 20 % Großhandelsrabatt. Katalog wird gesendet! ✨',
    inlineTranslation: '🌐 [Deutsch]: „Bitte senden Sie uns den endgültigen Mengenpreis für 50 Logo-Jacken.“'
  },
  pt: {
    greeting: 'Boa Tarde 👋',
    heroSub: 'Seus <strong>5 aplicativos de mensagem</strong> resumidos em 4 prioridades.',
    meta: '📊 <strong>28 mensagens</strong> em 5 apps — a IA filtrou <strong>21 conversas comuns</strong>. <strong>4 prioridades</strong>:',
    headers: ['Status', 'Contato e App', 'Resumo IA', 'Valor', 'Ação'],
    statuses: ['🔴 Frustrado', '🟢 Pago • Pronto', '🟡 Até 16h', '🟣 Lead Quente'],
    summaries: [
      'Aguardando há 14h orçamento de 50 jaquetas — responda primeiro',
      'Pedido por áudio (3 moletons) + comprovante verificado',
      'Aguarda confirmação de entrega em Dubai e fatura revisada',
      'Pediu preço de atacado para 15 moletons no Instagram'
    ],
    actions: ['Responder →', 'Confirmar →', 'Abrir →', 'Orçar →'],
    aiDraft: name => `Olá ${name}! Recebemos sua mensagem e já estamos enviando todos os detalhes agora mesmo ✨`,
    askSummaryTitle: '✨ Resumo Unificado Multi-Canal (Português):',
    ruleReply: 'Oferecemos 20% de desconto no atacado para 10+ peças. Enviando catálogo! ✨',
    inlineTranslation: '🌐 [Português]: "Por favor, envie o valor final e prazo de entrega para 50 jaquetas."'
  },
  it: {
    greeting: 'Buon Pomeriggio 👋',
    heroSub: 'Le tue <strong>5 app di messaggistica</strong> ridotte a 4 priorità chiare.',
    meta: '📊 <strong>28 messaggi</strong> ricevuti — l’IA ha filtrato <strong>21 chat secondarie</strong>. <strong>4 priorità</strong>:',
    headers: ['Stato', 'Contatto & App', 'Riepilogo IA', 'Valore', 'Azione'],
    statuses: ['🔴 Frustrato', '🟢 Pagato • Pronto', '🟡 Entro le 16', '🟣 Lead Caldo'],
    summaries: [
      'Attende da 14 ore preventivo per 50 giacche — rispondi subito',
      'Ordine vocale (3 felpe) + ricevuta di pagamento verificata',
      'Attende conferma consegna Dubai e fattura PDF aggiornata',
      'Richiesta listino ingrosso per 15 felpe su Instagram'
    ],
    actions: ['Rispondi →', 'Conferma →', 'Apri →', 'Preventivo →'],
    aiDraft: name => `Ciao ${name}! Grazie per averci scritto — ti inviamo subito tutti i dettagli richiesti ✨`,
    askSummaryTitle: '✨ Riepilogo Unificato (Italiano):',
    ruleReply: 'Per 10+ pezzi offriamo il 20% di sconto ingrosso. Catalogo in invio! ✨',
    inlineTranslation: '🌐 [Italiano]: "Condividi il preventivo finale e i tempi di consegna per 50 giacche."'
  },
  ru: {
    greeting: 'Добрый день 👋',
    heroSub: 'Ваши <strong>5 мессенджеров</strong> сведены к 4 главным приоритетам.',
    meta: '📊 Получено <strong>28 сообщений</strong> — ИИ отфильтровал <strong>21 обычный чат</strong>. <strong>4 важные задачи</strong>:',
    headers: ['Статус', 'Контакт и канал', 'Сводка ИИ', 'Сумма', 'Действие'],
    statuses: ['🔴 Недоволен', '🟢 Оплачено', '🟡 До 16:00', '🟣 Горячий лид'],
    summaries: [
      'Ждет расчет на 50 курток уже 14 часов — ответьте в первую очередь',
      'Голосовой заказ (3 худи) + чек оплаты подтвержден',
      'Ждет подтверждения доставки в Дубай и обновленный счет',
      'Запрос оптовой цены на 15 худи из Instagram Reels'
    ],
    actions: ['Ответить →', 'Подтвердить →', 'Открыть →', 'Расчет →'],
    aiDraft: name => `Здравствуйте, ${name}! Спасибо за сообщение — уже отправляем все детали и обновленную информацию ✨`,
    askSummaryTitle: '✨ Общая сводка по всем каналам (Русский):',
    ruleReply: 'При заказе от 10 шт. действует оптовая скидка 20%. Отправляем каталог! ✨',
    inlineTranslation: '🌐 [Русский]: «Пожалуйста, пришлите финальную оптовую цену на 50 фирменных курток.»'
  },
  zh: {
    greeting: '下午好 👋',
    heroSub: '您的 <strong>5 个消息平台</strong>已精简为 4 项核心优先事项。',
    meta: '📊 收到 <strong>28 条消息</strong> — AI 已过滤 <strong>21 条普通对话</strong>。仅需处理 <strong>4 项重点</strong>：',
    headers: ['状态', '客户与渠道', 'AI 摘要', '金额', '操作'],
    statuses: ['🔴 客户不满', '🟢 已付款', '🟡 16点截止', '🟣 热门商机'],
    summaries: [
      '等待 50 件定制夹克报价已 14 小时 — 请优先回复',
      '语音订单（3件卫衣）+ 付款凭证已核实',
      '等待迪拜送货确认及更新后的 PDF 发票',
      '通过 Instagram 短视频询问 15 件卫衣批发价'
    ],
    actions: ['回复 →', '确认 →', '查看 →', '报价 →'],
    aiDraft: name => `您好 ${name}！已收到您的消息，我们正在为您发送完整报价和最新进度 ✨`,
    askSummaryTitle: '✨ 全平台 AI 汇总 (中文)：',
    ruleReply: '满 10 件即可享受 8 折批发价，正在为您发送产品目录！✨',
    inlineTranslation: '🌐 [中文翻译]：“请告知 50 件定制 Logo 夹克的最终批发价和交货时间。”'
  },
  ja: {
    greeting: 'こんにちは 👋',
    heroSub: '<strong>5つのメッセージアプリ</strong>を4つの重要タスクに集約しました。',
    meta: '📊 <strong>28件のメッセージ</strong>を受信 — AIが<strong>21件</strong>を自動整理。対応が必要な<strong>4件</strong>：',
    headers: ['ステータス', '顧客・チャネル', 'AI要約', '金額', '操作'],
    statuses: ['🔴 至急対応', '🟢 入金確認済', '🟡 16時締切', '🟣 有望リード'],
    summaries: [
      'カスタムジャケット50着の見積もりを14時間待機中 — 最優先返信',
      '音声注文（パーカー3着）＋送金レシート確認完了',
      'ドバイ配送確認と修正版PDF請求書の送付待ち',
      'Instagramリールから15着の卸売価格の問い合わせ'
    ],
    actions: ['返信 →', '確定 →', '開く →', '見積 →'],
    aiDraft: name => `${name}様、ご連絡ありがとうございます！ご要望を確認いたしましたので、詳細をすぐにお送りします ✨`,
    askSummaryTitle: '✨ 全チャネルAIサマリー (日本語)：',
    ruleReply: '10点以上のご注文で20%卸売割引が適用されます。カタログをお送りします！✨',
    inlineTranslation: '🌐 [日本語訳]：「カスタムロゴジャケット50着の最終見積もりと納期を教えてください。」'
  },
  ko: {
    greeting: '안녕하세요 👋',
    heroSub: '<strong>5개의 메신저 앱</strong>을 4가지 핵심 우선순위로 정리했습니다.',
    meta: '📊 총 <strong>28건의 메시지</strong> 수신 — AI가 <strong>21건</strong>을 자동 필터링했습니다. <strong>4건의 핵심 업무</strong>:',
    headers: ['상태', '고객 및 채널', 'AI 요약', '금액', '작업'],
    statuses: ['🔴 불만 고객', '🟢 결제 완료', '🟡 오후 4시 마감', '🟣 핵심 리드'],
    summaries: [
      '맞춤 재킷 50벌 견적을 14시간째 대기 중 — 최우선 답변 필요',
      '음성 주문(후드 3벌) + 입금 영수증 자동 검증 완료',
      '두바이 배송 확인 및 수정된 PDF 인보이스 발송 대기',
      '인스타그램 릴스를 통해 후드 15벌 도매가 문의'
    ],
    actions: ['답변 →', '확정 →', '열기 →', '견적 →'],
    aiDraft: name => `안녕하세요 ${name}님! 문의 감사합니다. 요청하신 상세 내용과 업데이트를 바로 공유해 드립니다 ✨`,
    askSummaryTitle: '✨ 전체 채널 통합 AI 요약 (한국어):',
    ruleReply: '10벌 이상 주문 시 20% 도매 할인이 적용됩니다. 카탈로그를 바로 보내드립니다! ✨',
    inlineTranslation: '🌐 [한국어 번역]: "커스텀 로고 재킷 50벌 최종 견적과 배송 일정을 알려주세요."'
  },
  id: {
    greeting: 'Selamat Siang 👋',
    heroSub: '<strong>5 aplikasi pesan</strong> Anda diringkas menjadi 4 prioritas utama.',
    meta: '📊 <strong>28 pesan</strong> masuk dari 5 aplikasi — AI menyaring <strong>21 chat biasa</strong>. <strong>4 prioritas</strong>:',
    headers: ['Status', 'Kontak & App', 'Ringkasan AI', 'Nilai', 'Aksi'],
    statuses: ['🔴 Kecewa', '🟢 Lunas • Siap', '🟡 Batas 16.00', '🟣 Prospek Panas'],
    summaries: [
      'Menunggu 14 jam untuk penawaran 50 jaket — balas terlebih dahulu',
      'Pesanan pesan suara (3 hoodie) + bukti transfer terverifikasi',
      'Menunggu konfirmasi pengiriman Dubai & invoice PDF baru',
      'Menanyakan harga grosir 15 hoodie dari Instagram Reel'
    ],
    actions: ['Balas →', 'Konfirmasi →', 'Buka →', 'Kirim Harga →'],
    aiDraft: name => `Halo ${name}! Terima kasih sudah menghubungi kami — detail lengkap & pembaruan segera kami kirimkan ✨`,
    askSummaryTitle: '✨ Ringkasan Terpadu Semua Aplikasi (Indonesia):',
    ruleReply: 'Pembelian 10+ pcs mendapat diskon grosir 20%. Katalog segera dikirim! ✨',
    inlineTranslation: '🌐 [Indonesia]: "Mohon info harga grosir final dan jadwal pengiriman untuk 50 jaket."'
  },
  ms: {
    greeting: 'Selamat Petang 👋',
    heroSub: '<strong>5 aplikasi mesej</strong> anda diringkaskan kepada 4 keutamaan.',
    meta: '📊 <strong>28 mesej</strong> diterima — AI menapis <strong>21 perbualan biasa</strong>. <strong>4 item penting</strong>:',
    headers: ['Status', 'Pelanggan & App', 'Ringkasan AI', 'Nilai', 'Tindakan'],
    statuses: ['🔴 Kurang Puas', '🟢 Dibayar', '🟡 4 Petang', '🟣 Prospek Hangat'],
    summaries: [
      'Menunggu 14 jam sebut harga 50 jaket — balas segera',
      'Pesanan nota suara (3 hoodie) + resit bayaran disahkan',
      'Menunggu pengesahan penghantaran Dubai & invois terkini',
      'Bertanya harga borong 15 hoodie melalui Instagram'
    ],
    actions: ['Balas →', 'Sahkan →', 'Buka →', 'Sebut Harga →'],
    aiDraft: name => `Hai ${name}! Terima kasih menghubungi kami — butiran penuh sedang dikongsi sekarang ✨`,
    askSummaryTitle: '✨ Ringkasan Gabungan Semua Saluran (Melayu):',
    ruleReply: 'Diskaun borong 20% untuk 10+ helai. Katalog sedang dihantar! ✨',
    inlineTranslation: '🌐 [Melayu]: "Sila kongsikan harga borong akhir dan tarikh penghantaran 50 jaket."'
  },
  nl: {
    greeting: 'Goedemiddag 👋',
    heroSub: 'Uw <strong>5 berichtenapps</strong> teruggebracht tot 4 duidelijke prioriteiten.',
    meta: '📊 <strong>28 berichten</strong> ontvangen — AI filterde <strong>21 gewone chats</strong>. <strong>4 prioriteiten</strong>:',
    headers: ['Status', 'Contact & App', 'AI-Samenvatting', 'Waarde', 'Actie'],
    statuses: ['🔴 Gefrustreerd', '🟢 Betaald', '🟡 Deadline 16u', '🟣 Warme Lead'],
    summaries: [
      'Wacht 14 uur op offerte voor 50 bedrijfsjassen — reageer direct',
      'Spraakbestelling (3 hoodies) + betaalbewijs geverifieerd',
      'Wacht op leveringsbevestiging Dubai & aangepaste factuur',
      'Groothandelsprijs gevraagd voor 15 hoodies via Instagram'
    ],
    actions: ['Antwoord →', 'Bevestig →', 'Open →', 'Offerte →'],
    aiDraft: name => `Hoi ${name}! Bedankt voor je bericht — we sturen je direct alle details en de laatste update ✨`,
    askSummaryTitle: '✨ Gecombineerd AI-Overzicht (Nederlands):',
    ruleReply: 'Vanaf 10 stuks bieden wij 20% groothandelskorting. Catalogus wordt verstuurd! ✨',
    inlineTranslation: '🌐 [Nederlands]: "Deel alstublieft de definitieve bulkprijs voor 50 logo-jassen."'
  },
  pl: {
    greeting: 'Dzień dobry 👋',
    heroSub: 'Twoje <strong>5 komunikatorów</strong> skrócone do 4 jasnych priorytetów.',
    meta: '📊 Odebrano <strong>28 wiadomości</strong> — AI odfiltrowało <strong>21 zwykłych czatów</strong>. <strong>4 priorytety</strong>:',
    headers: ['Status', 'Kontakt i App', 'Podsumowanie AI', 'Wartość', 'Akcja'],
    statuses: ['🔴 Zniecierpliwiony', '🟢 Opłacone', '🟡 Do 16:00', '🟣 Gorący Lead'],
    summaries: [
      'Czeka 14h na wycenę 50 kurtek z logo — odpowiedz najpierw',
      'Zamówienie głosowe (3 bluzy) + potwierdzenie przelewu OK',
      'Czeka na potwierdzenie dostawy do Dubaju i nową fakturę',
      'Zapytanie o cenę hurtową 15 bluz z Instagram Reels'
    ],
    actions: ['Odpowiedz →', 'Potwierdź →', 'Otwórz →', 'Wycena →'],
    aiDraft: name => `Cześć ${name}! Dziękujemy za wiadomość — przesyłamy pełne szczegóły od razu ✨`,
    askSummaryTitle: '✨ Zbiorcze podsumowanie AI (Polski):',
    ruleReply: 'Przy 10+ sztukach oferujemy 20% rabatu hurtowego. Wysyłamy katalog! ✨',
    inlineTranslation: '🌐 [Polski]: "Proszę o ostateczną wycenę hurtową i termin dla 50 kurtek."'
  },
  vi: {
    greeting: 'Chào buổi chiều 👋',
    heroSub: '<strong>5 ứng dụng nhắn tin</strong> được tóm gọn thành 4 ưu tiên rõ ràng.',
    meta: '📊 Nhận <strong>28 tin nhắn</strong> từ 5 ứng dụng — AI đã lọc <strong>21 tin thường</strong>. <strong>4 việc cần xử lý</strong>:',
    headers: ['Trạng thái', 'Khách & Ứng dụng', 'Tóm tắt AI', 'Giá trị', 'Hành động'],
    statuses: ['🔴 Khách gấp', '🟢 Đã thanh toán', '🟡 Hạn 16:00', '🟣 Khách tiềm năng'],
    summaries: [
      'Đợi báo giá 50 áo khoác suốt 14 giờ — cần phản hồi ngay',
      'Đơn hàng ghi âm (3 áo hoodie) + đã xác minh biên lai chuyển khoản',
      'Chờ xác nhận giao hàng Dubai và hóa đơn PDF mới',
      'Hỏi giá sỉ 15 áo hoodie qua Instagram Reel'
    ],
    actions: ['Trả lời →', 'Xác nhận →', 'Mở →', 'Báo giá →'],
    aiDraft: name => `Chào ${name}! Cảm ơn bạn đã nhắn tin — chúng tôi đang gửi đầy đủ chi tiết ngay bây giờ ✨`,
    askSummaryTitle: '✨ Tóm tắt AI đa nền tảng (Tiếng Việt):',
    ruleReply: 'Đơn từ 10 sản phẩm được giảm giá sỉ 20%. Đang gửi catalog ngay! ✨',
    inlineTranslation: '🌐 [Tiếng Việt]: "Vui lòng gửi báo giá sỉ cuối cùng cho 50 áo khoác in logo."'
  },
  th: {
    greeting: 'สวัสดีตอนบ่าย 👋',
    heroSub: 'สรุป <strong>5 แอปแชท</strong>ของคุณเหลือเพียง 4 เรื่องสำคัญ',
    meta: '📊 ได้รับ <strong>28 ข้อความ</strong> — AI กรองแชททั่วไปออก <strong>21 รายการ</strong> เหลือ <strong>4 งานด่วน</strong>:',
    headers: ['สถานะ', 'ลูกค้าและแอป', 'สรุปโดย AI', 'มูลค่า', 'จัดการ'],
    statuses: ['🔴 ลูกค้ารอนาน', '🟢 ชำระแล้ว', '🟡 ครบกำหนด 16:00', '🟣 ลีดสำคัญ'],
    summaries: [
      'รอใบเสนอราคาเสื้อแจ็คเก็ต 50 ตัวมานาน 14 ชม. — ตอบกลับด่วน',
      'ออเดอร์จากข้อความเสียง (ฮู้ด 3 ตัว) + ตรวจสอบสลิปโอนเงินแล้ว',
      'รอยืนยันการจัดส่งดูไบและใบแจ้งหนี้ PDF ฉบับใหม่',
      'สอบถามราคาส่งฮู้ด 15 ตัวจาก Instagram Reel'
    ],
    actions: ['ตอบกลับ →', 'ยืนยัน →', 'เปิดดู →', 'เสนอราคา →'],
    aiDraft: name => `สวัสดีคุณ ${name}! ได้รับข้อความเรียบร้อยแล้ว กำลังส่งรายละเอียดทั้งหมดให้ทันทีครับ ✨`,
    askSummaryTitle: '✨ สรุปรวมทุกช่องทางโดย AI (ไทย):',
    ruleReply: 'สั่งซื้อ 10 ชิ้นขึ้นไปรับส่วนลดราคาส่ง 20% ทันที กำลังส่งแคตตาล็อกครับ! ✨',
    inlineTranslation: '🌐 [แปลไทย]: "กรุณาแจ้งราคาส่งสุดท้ายและกำหนดส่งมอบสำหรับแจ็คเก็ต 50 ตัว"'
  }
};

function getLangMeta(code) {
  return LANGUAGES.find(l => l.code === code) || LANGUAGES[0];
}

function getLangPack(code) {
  return LANG_PACKS[code] || LANG_PACKS.en;
}
