export interface TazkoLanguage {
  code: string;
  label: string;
  native: string;
  flag: string;
  rtl: boolean;
  aiQualityStatus: 'validated' | 'supported_untested';
}

export const TAZKO_LANGUAGES: readonly TazkoLanguage[] = [
  { code: 'ur', label: 'Roman Urdu', native: 'Roman Urdu', flag: '🇵🇰', rtl: false, aiQualityStatus: 'validated' },
  { code: 'en', label: 'English', native: 'English', flag: '🇺🇸', rtl: false, aiQualityStatus: 'validated' },
  { code: 'urdu_script', label: 'Urdu', native: 'اردو', flag: '🇵🇰', rtl: true, aiQualityStatus: 'validated' },
  { code: 'ar', label: 'Arabic', native: 'العربية', flag: '🇦🇪', rtl: true, aiQualityStatus: 'validated' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', flag: '🇮🇳', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', flag: '🇮🇳', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'ps', label: 'Pashto', native: 'پښتو', flag: '🇦🇫', rtl: true, aiQualityStatus: 'supported_untested' },
  { code: 'fa', label: 'Persian', native: 'فارسی', flag: '🇮🇷', rtl: true, aiQualityStatus: 'supported_untested' },
  { code: 'bn', label: 'Bengali', native: 'বাংলা', flag: '🇧🇩', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'tr', label: 'Turkish', native: 'Türkçe', flag: '🇹🇷', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'es', label: 'Spanish', native: 'Español', flag: '🇪🇸', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'fr', label: 'French', native: 'Français', flag: '🇫🇷', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'de', label: 'German', native: 'Deutsch', flag: '🇩🇪', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'pt', label: 'Portuguese', native: 'Português', flag: '🇧🇷', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'it', label: 'Italian', native: 'Italiano', flag: '🇮🇹', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'ru', label: 'Russian', native: 'Русский', flag: '🇷🇺', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'zh', label: 'Chinese', native: '中文', flag: '🇨🇳', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'ja', label: 'Japanese', native: '日本語', flag: '🇯🇵', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'ko', label: 'Korean', native: '한국어', flag: '🇰🇷', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia', flag: '🇮🇩', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'ms', label: 'Malay', native: 'Bahasa Melayu', flag: '🇲🇾', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'nl', label: 'Dutch', native: 'Nederlands', flag: '🇳🇱', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'pl', label: 'Polish', native: 'Polski', flag: '🇵🇱', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'vi', label: 'Vietnamese', native: 'Tiếng Việt', flag: '🇻🇳', rtl: false, aiQualityStatus: 'supported_untested' },
  { code: 'th', label: 'Thai', native: 'ไทย', flag: '🇹🇭', rtl: false, aiQualityStatus: 'supported_untested' },
] as const;

export function getLanguageByCode(code: string): TazkoLanguage {
  return TAZKO_LANGUAGES.find((l) => l.code === code) ?? TAZKO_LANGUAGES[0]!;
}
