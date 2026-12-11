import { Injectable } from '@nestjs/common';
import { AiGateway, type AiProviderConfig } from '@tazko/ai';

export type DetectedScript = 'LATIN' | 'DEVANAGARI' | 'ARABIC_URDU' | 'MIXED';
export type TranscriptScriptPref = 'ROMAN_URDU' | 'URDU_SCRIPT' | 'ENGLISH' | 'HINDI_SCRIPT' | 'ORIGINAL';

export interface TranscriptNormalizationResult {
  rawTranscript: string;
  normalizedTranscript: string;
  detectedScript: DetectedScript;
  targetScript: TranscriptScriptPref;
  mode: 'passthrough' | 'deterministic_translit' | 'live_llm_translit' | 'live_llm_translate';
  latencyMs: number;
  lowConfidence: boolean;
  unclearReason?: string;
}

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const ARABIC_URDU_RE = /[\u0600-\u06FF]/;
const LATIN_RE = /[A-Za-z]/;

export function detectTranscriptScript(text: string): DetectedScript {
  const hasDev = DEVANAGARI_RE.test(text);
  const hasUr = ARABIC_URDU_RE.test(text);
  const hasLat = LATIN_RE.test(text);
  if (hasDev && hasUr) return 'MIXED';
  if (hasDev && hasLat) return 'MIXED';
  if (hasUr && hasLat) return 'MIXED';
  if (hasDev) return 'DEVANAGARI';
  if (hasUr) return 'ARABIC_URDU';
  return 'LATIN';
}

export function hasNonLatinIndicOrUrduScript(text: string): boolean {
  return DEVANAGARI_RE.test(text) || ARABIC_URDU_RE.test(text);
}

/**
 * Deterministic phrase & word dictionary + character fallback transliterator
 * for Devanagari (Hindi) and Perso-Arabic (Urdu) -> clean Roman Urdu Latin script.
 * Guarantees ZERO Devanagari/Urdu characters leak when Roman Urdu is active, even offline!
 */
const DEVANAGARI_WORD_MAP: Record<string, string> = {
  'मुझे': 'Mujhe',
  'मेरा': 'mera',
  'मेरी': 'meri',
  'मेरे': 'mere',
  'मैं': 'main',
  'मैंने': 'maine',
  'व्हाट्सएप': 'WhatsApp',
  'व्हाट्सऐप': 'WhatsApp',
  'वाट्सएप': 'WhatsApp',
  'टेलीग्राम': 'Telegram',
  'जीमेल': 'Gmail',
  'आउटलुक': 'Outlook',
  'ईमेल': 'email',
  'ईमेल्स': 'emails',
  'मैसेज': 'message',
  'मैसेजेस': 'messages',
  'के': 'ke',
  'की': 'ki',
  'का': 'ka',
  'को': 'ko',
  'लिए': 'liye',
  'से': 'se',
  'पर': 'par',
  'पे': 'pe',
  'में': 'mein',
  'बताओ': 'batao',
  'बताइए': 'bataiye',
  'बताएं': 'batayein',
  'दिखाओ': 'dikhao',
  'उसको': 'Usko',
  'उसे': 'use',
  'इसको': 'Isko',
  'इसका': 'iska',
  'रिप्लाई': 'reply',
  'करो': 'karo',
  'करें': 'karein',
  'कर': 'kar',
  'दो': 'do',
  'दें': 'dein',
  'भेजो': 'bhejo',
  'भेज': 'bhej',
  'बोलो': 'bolo',
  'बोलूं': 'bolo',
  'कहो': 'kaho',
  'आज': 'Aaj',
  'सारे': 'saare',
  'सभी': 'sabhi',
  'प्लेटफॉर्म्स': 'platforms',
  'प्लेटफार्म': 'platform',
  'कितने': 'kitne',
  'आए': 'aaye',
  'आये': 'aaye',
  'आई': 'aayi',
  'हैं': 'hain',
  'है': 'hai',
  'था': 'tha',
  'थी': 'thi',
  'क्या': 'kya',
  'कोई': 'koi',
  'नहीं': 'nahi',
  'हाँ': 'haan',
  'हां': 'haan',
  'ठीक': 'theek',
  'रोमन': 'Roman',
  'उर्दू': 'Urdu',
  'हिंदी': 'Hindi',
  'हिन्दी': 'Hindi',
  'बात': 'baat',
  'लिखो': 'likho',
  'क्यों': 'kyun',
  'रहे': 'rahe',
  'हो': 'ho',
  'तुम': 'tum',
  'आप': 'aap',
  'आपका': 'aapka',
  'आपकी': 'aapki',
  'सामान': 'saaman',
  'शाम': 'shaam',
  'तक': 'tak',
  'घर': 'ghar',
  'पहुंच': 'pohanch',
  'पहुँच': 'pohanch',
  'जाएगा': 'jayega',
  'ज़ैनब': 'Zainab',
  'जैनब': 'Zainab',
  'अली': 'Ali',
  'बिलाल': 'Bilal',
  'अहमद': 'Ahmed',
  'ड्राफ्ट': 'draft',
  'पेंडिंग': 'pending',
  'सेंड': 'send',
  'वही': 'wohi',
  'वो': 'woh',
  'यह': 'yeh',
  'ये': 'yeh',
  'ऑर्डर': 'order',
  'तैयार': 'ready',
  'रेडी': 'ready',
  'इसके': 'Iske',
  'अलावा': 'ilawa',
  'इलावा': 'ilawa',
  'इंपॉर्टेंट': 'important',
  'जरूरी': 'zaroori',
  'ज़रूरी': 'zaroori',
  'पास': 'paas',
  'सलाम': 'Salam',
  'शुक्रिया': 'Shukriya',
};

const URDU_WORD_MAP: Record<string, string> = {
  'زینب': 'Zainab',
  'علی': 'Ali',
  'بلال': 'Bilal',
  'احمد': 'Ahmed',
  'طارق': 'Tariq',
  'محمود': 'Mahmood',
  'کو': 'ko',
  'کی': 'ki',
  'کے': 'ke',
  'کا': 'ka',
  'سے': 'se',
  'پر': 'par',
  'پہ': 'pe',
  'میں': 'mein',
  'بولوں': 'bolo',
  'بولو': 'bolo',
  'کہ': 'ke',
  'آپ': 'aap',
  'آپکا': 'aapka',
  'آپکی': 'aapki',
  'جو': 'jo',
  'سامان': 'saaman',
  'ہے': 'hai',
  'ہیں': 'hain',
  'وہ': 'woh',
  'شام': 'shaam',
  'تک': 'tak',
  'گھر': 'ghar',
  'پہنچ': 'pohanch',
  'جائے': 'jaye',
  'گا': 'ga',
  'گی': 'gi',
  'اس': 'is',
  'اسکے': 'iske',
  'علاوہ': 'ilawa',
  'کتنے': 'kitne',
  'میسجز': 'messages',
  'میسج': 'message',
  'آئے': 'aaye',
  'آئی': 'aayi',
  'سارے': 'saare',
  'پلیٹ': 'plat',
  'فارمز': 'forms',
  'پلیٹفارمز': 'platforms',
  'واٹس': 'Whats',
  'ایپ': 'App',
  'واٹسایپ': 'WhatsApp',
  'ای': 'e',
  'میل': 'mail',
  'ایمیل': 'email',
  'جی': 'G',
  'آؤٹ': 'Out',
  'لک': 'look',
  'ٹیلیگرام': 'Telegram',
  'مجھے': 'mujhe',
  'میرا': 'mera',
  'میری': 'meri',
  'میرے': 'mere',
  'میںنے': 'maine',
  'نے': 'ne',
  'کیا': 'kya',
  'کوئی': 'koi',
  'نہیں': 'nahi',
  'ہاں': 'haan',
  'ٹھیک': 'theek',
  'رومن': 'Roman',
  'اردو': 'Urdu',
  'ہندی': 'Hindi',
  'بات': 'baat',
  'لکھو': 'likho',
  'کیوں': 'kyun',
  'رہے': 'rahe',
  'ہو': 'ho',
  'بتاؤ': 'batao',
  'دکھاؤ': 'dikhao',
  'اسکو': 'usko',
  'ریپلائی': 'reply',
  'کرو': 'karo',
  'بھیجو': 'bhejo',
  'بھیج': 'bhej',
  'دو': 'do',
  'ڈرافٹ': 'draft',
  'پینڈنگ': 'pending',
  'سینڈ': 'send',
  'آج': 'aaj',
  'اہم': 'important',
  'ضروری': 'zaroori',
  'پاس': 'paas',
  'سلام': 'Salam',
  'السلام': 'Assalam',
  'علیکم': 'o-Alaikum',
  'شکریہ': 'Shukriya',
  'آرڈر': 'order',
  'تیار': 'ready',
  'ریڈی': 'ready',
  'وہی': 'wohi',
  'یہ': 'yeh',
  'ابھی': 'abhi',
  'بنایا': 'banaya',
  'تھا': 'tha',
  'پڑھ': 'parh',
  'کر': 'kar',
  'سناؤ': 'sunao',
};

const DEVANAGARI_CHAR_MAP: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'oo', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ँ': 'n', '्': '',
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ज़': 'z',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'फ़': 'f', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'ड़': 'r', 'ढ़': 'rh', '।': '.', '०': '0', '१': '1', '२': '2',
  '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

const URDU_CHAR_MAP: Record<string, string> = {
  'ا': 'a', 'آ': 'aa', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ٹ': 't', 'ث': 's', 'ج': 'j', 'چ': 'ch', 'ح': 'h',
  'خ': 'kh', 'د': 'd', 'ڈ': 'd', 'ذ': 'z', 'ر': 'r', 'ڑ': 'r', 'ز': 'z', 'ژ': 'zh', 'س': 's', 'ش': 'sh',
  'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ک': 'k', 'ك': 'k',
  'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ں': 'n', 'و': 'o', 'ہ': 'h', 'ھ': 'h', 'ء': '', 'ی': 'i',
  'ي': 'i', 'ے': 'e', '؟': '?', '۔': '.', '،': ',',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

export function deterministicTransliterateToRomanUrdu(input: string): string {
  const cleaned = input.replace(/।/g, '.').replace(/؟/g, '?').replace(/۔/g, '.').replace(/،/g, ',').trim();
  const tokens = cleaned.split(/(\s+|[.,!?;:"'()]+)/);
  const mapped = tokens.map((tok) => {
    if (!tok || !hasNonLatinIndicOrUrduScript(tok)) return tok;
    if (DEVANAGARI_WORD_MAP[tok]) return DEVANAGARI_WORD_MAP[tok]!;
    if (URDU_WORD_MAP[tok]) return URDU_WORD_MAP[tok]!;

    // Character-by-character phonetic transliteration fallback (guarantees ZERO Devanagari/Urdu leakage!)
    let out = '';
    for (const ch of tok) {
      if (DEVANAGARI_CHAR_MAP[ch] !== undefined) out += DEVANAGARI_CHAR_MAP[ch];
      else if (URDU_CHAR_MAP[ch] !== undefined) out += URDU_CHAR_MAP[ch];
      else if (!DEVANAGARI_RE.test(ch) && !ARABIC_URDU_RE.test(ch)) out += ch;
    }
    return out;
  });

  let joined = mapped
    .join('')
    .replace(/\bWhats\s+App\b/gi, 'WhatsApp')
    .replace(/\bplat\s+forms\b/gi, 'platforms')
    .replace(/\be\s+mail\b/gi, 'email')
    .replace(/\bG\s+mail\b/gi, 'Gmail')
    .replace(/\bOut\s+look\b/gi, 'Outlook')
    .replace(/\bjaye\s+ga\b/gi, 'jayega')
    .replace(/\baap\s+ka\b/gi, 'aapka')
    .replace(/\bis\s+ke\b/gi, 'iske')
    .replace(/\s+([.,!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (joined.length > 0) {
    joined = joined.charAt(0).toUpperCase() + joined.slice(1);
  }
  return joined;
}

/**
 * Assesses whether a transcript is truly empty, extremely low-confidence, or a known ASR hallucination
 * (such as "The heat" or "Thank you for watching").
 * CRITICAL: NEVER rejects valid short conversational words like "Hello", "Okay", "Haan", "Yes",
 * "Achha", "Thank you", "Theek hai", "Hi", "No"!
 */
export function assessTranscriptQuality(
  transcript: string,
  confidence?: number | null,
): { ok: boolean; lowConfidence: boolean; reason?: string } {
  const clean = transcript.trim();
  if (clean.length === 0 || /^[\s.,!?;:\-…]+$/.test(clean)) {
    return { ok: false, lowConfidence: true, reason: 'Empty or silence-only transcript' };
  }
  if (typeof confidence === 'number' && Number.isFinite(confidence) && confidence < 0.3) {
    return { ok: false, lowConfidence: true, reason: `Very low speech recognition confidence (${Math.round(confidence * 100)}%)` };
  }

  // Known Whisper/Realtime silence-hallucination artifacts ONLY (never valid short conversational words!)
  const lower = clean.toLowerCase().replace(/[.,!?]+$/g, '').trim();
  const noiseArtifacts = new Set([
    'the heat',
    'thank you for watching',
    'thanks for watching',
    'subtitles by',
    'amara.org',
    'mbc 뉴스',
  ]);
  if (noiseArtifacts.has(lower)) {
    return { ok: false, lowConfidence: true, reason: `Known speech recognition silence artifact ("${clean}")` };
  }

  return { ok: true, lowConfidence: false };
}

@Injectable()
export class TranscriptNormalizerService {
  private readonly gateway = new AiGateway();

  async normalizeTranscript(params: {
    rawTranscript: string;
    targetScript: TranscriptScriptPref;
    confidence?: number | null;
    workspaceId: string;
    workspaceAiEnabled: boolean;
    providerConfigs: AiProviderConfig[];
  }): Promise<TranscriptNormalizationResult> {
    const started = Date.now();
    const raw = (params.rawTranscript || '').trim();
    const detectedScript = detectTranscriptScript(raw);

    // Fast path 1: ORIGINAL or already matching target script -> zero LLM latency!
    if (
      params.targetScript === 'ORIGINAL' ||
      (params.targetScript === 'ROMAN_URDU' && detectedScript === 'LATIN') ||
      (params.targetScript === 'URDU_SCRIPT' && detectedScript === 'ARABIC_URDU') ||
      (params.targetScript === 'HINDI_SCRIPT' && detectedScript === 'DEVANAGARI')
    ) {
      const q = assessTranscriptQuality(raw, params.confidence);
      return {
        rawTranscript: raw,
        normalizedTranscript: raw,
        detectedScript,
        targetScript: params.targetScript,
        mode: 'passthrough',
        latencyMs: Date.now() - started,
        lowConfidence: !q.ok,
        unclearReason: q.reason,
      };
    }

    // Target: ROMAN_URDU from Devanagari / Urdu Perso-Arabic / Mixed
    if (params.targetScript === 'ROMAN_URDU') {
      const detCandidate = deterministicTransliterateToRomanUrdu(raw);

      if (params.workspaceAiEnabled && params.providerConfigs.length > 0 && raw.length >= 4) {
        try {
          const aiRes = await this.gateway.completeText({
            workspaceId: params.workspaceId,
            feature: 'transcript_roman_urdu_normalize',
            complexity: 'light',
            taskKind: 'text',
            maxTokens: 160,
            workspaceAiEnabled: params.workspaceAiEnabled,
            providerConfigs: params.providerConfigs,
            systemPrompt:
              'Convert the following spoken Urdu/Hindi transcript into natural, clean Roman Urdu (Latin alphabet ONLY). ' +
              'RULES:\n' +
              '1. Output ONLY the Roman Urdu sentence — no explanations, no quotes, no Devanagari, no Arabic/Urdu script.\n' +
              '2. Transliterate Urdu meaning cleanly into natural Pakistani Roman Urdu (NOT English translation).\n' +
              '3. Preserve ALL proper names (Zainab Ali, Bilal, Ahmed), numbers, dates, currency amounts, emails, URLs, and English words (WhatsApp, Gmail, Outlook, Telegram, messages, reply, draft, send, platforms) accurately.\n' +
              '4. Never invent or alter the user intent.',
            userPrompt: raw,
          });
          const candidate = (aiRes.data ?? '').trim().replace(/^["']|["']$/g, '');
          // Validate: non-empty, ZERO Devanagari/Urdu characters, preserves all digit sequences!
          const rawDigits = (raw.match(/\d+/g) ?? []).join(',');
          const candDigits = (candidate.match(/\d+/g) ?? []).join(',');
          if (
            aiRes.mode === 'live' &&
            candidate.length >= 2 &&
            !hasNonLatinIndicOrUrduScript(candidate) &&
            (rawDigits === '' || rawDigits === candDigits)
          ) {
            const q = assessTranscriptQuality(candidate, params.confidence);
            return {
              rawTranscript: raw,
              normalizedTranscript: candidate,
              detectedScript,
              targetScript: 'ROMAN_URDU',
              mode: 'live_llm_translit',
              latencyMs: Date.now() - started,
              lowConfidence: !q.ok,
              unclearReason: q.reason,
            };
          }
        } catch {
          // Fall back cleanly to deterministic transliterator
        }
      }

      const q = assessTranscriptQuality(detCandidate, params.confidence);
      return {
        rawTranscript: raw,
        normalizedTranscript: detCandidate,
        detectedScript,
        targetScript: 'ROMAN_URDU',
        mode: 'deterministic_translit',
        latencyMs: Date.now() - started,
        lowConfidence: !q.ok,
        unclearReason: q.reason,
      };
    }

    // Target: ENGLISH (explicit translation when user selected English display transcript)
    if (params.targetScript === 'ENGLISH' && detectedScript !== 'LATIN' && params.workspaceAiEnabled && params.providerConfigs.length > 0) {
      try {
        const aiRes = await this.gateway.completeText({
          workspaceId: params.workspaceId,
          feature: 'transcript_english_translate',
          complexity: 'light',
          taskKind: 'translation',
          maxTokens: 160,
          workspaceAiEnabled: params.workspaceAiEnabled,
          providerConfigs: params.providerConfigs,
          systemPrompt: 'Translate the spoken utterance accurately into concise English, preserving all names, numbers, emails, and platform names. Output ONLY the translated text.',
          userPrompt: raw,
        });
        const candidate = (aiRes.data ?? '').trim();
        if (aiRes.mode === 'live' && candidate.length >= 2) {
          const q = assessTranscriptQuality(candidate, params.confidence);
          return {
            rawTranscript: raw,
            normalizedTranscript: candidate,
            detectedScript,
            targetScript: 'ENGLISH',
            mode: 'live_llm_translate',
            latencyMs: Date.now() - started,
            lowConfidence: !q.ok,
            unclearReason: q.reason,
          };
        }
      } catch {
        // Fallback below
      }
    }

    // Safe fallback
    const fallback = params.targetScript === 'ENGLISH' ? deterministicTransliterateToRomanUrdu(raw) : raw;
    const q = assessTranscriptQuality(fallback, params.confidence);
    return {
      rawTranscript: raw,
      normalizedTranscript: fallback,
      detectedScript,
      targetScript: params.targetScript,
      mode: 'deterministic_translit',
      latencyMs: Date.now() - started,
      lowConfidence: !q.ok,
      unclearReason: q.reason,
    };
  }
}
