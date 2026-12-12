/**
 * Centralized Dukan Mode Anti-Bloat Localized Copy Dictionary.
 * Keeps shopkeeper wording simple, direct, and nontechnical while preserving
 * full Business Pro terminology when workspace.mode === 'PRO'.
 */

export interface DukanCopySet {
  tabs: {
    today: string;
    messages: string;
    billsRider: string;
    khata: string;
    dukan: string;
  };
  voiceCta: string;
  readAloud: string;
  shaamKaHisab: string;
  paymentShield: string;
  passbookLink: string;
  orderingLink: string;
  soundboxLabel: string;
  statusGreen: string;
  statusAmber: string;
  statusRed: string;
}

const UR_COPY: DukanCopySet = {
  tabs: {
    today: 'Aaj',
    messages: 'Messages',
    billsRider: 'Bills & Rider',
    khata: 'Khata',
    dukan: 'Dukan',
  },
  voiceCta: 'Bol Kar Kaam Karo',
  readAloud: 'Aaj Ka Khulasa Suno',
  shaamKaHisab: 'Shaam Ka Hisab',
  paymentShield: 'Payment Proof Check',
  passbookLink: 'Customer Passbook Link',
  orderingLink: 'Dukan Order Link',
  soundboxLabel: 'AI Soundbox',
  statusGreen: 'Theek Hai',
  statusAmber: 'Check Karein',
  statusRed: 'Fori Tawajjah',
};

const EN_COPY: DukanCopySet = {
  tabs: {
    today: 'Aaj',
    messages: 'Messages',
    billsRider: 'Bills & Rider',
    khata: 'Khata',
    dukan: 'Dukan',
  },
  voiceCta: 'Bol Kar Kaam Karo',
  readAloud: 'Read Summary Aloud',
  shaamKaHisab: 'Evening Cash Closing',
  paymentShield: 'Payment Verification Shield',
  passbookLink: 'Customer Passbook Link',
  orderingLink: 'Shop Ordering Link',
  soundboxLabel: 'AI Soundbox',
  statusGreen: 'Healthy',
  statusAmber: 'Review Needed',
  statusRed: 'Action Required',
};

const URDU_SCRIPT_COPY: DukanCopySet = {
  tabs: {
    today: 'آج',
    messages: 'پیغامات',
    billsRider: 'بلز اور رائیڈر',
    khata: 'کھاتہ',
    dukan: 'دکان',
  },
  voiceCta: 'بول کر کام کرو',
  readAloud: 'آج کا خلاصہ سنیں',
  shaamKaHisab: 'شام کا حساب',
  paymentShield: 'پیمنٹ پروف چیک',
  passbookLink: 'کسٹمر پاس بک لنک',
  orderingLink: 'دکان آرڈر لنک',
  soundboxLabel: 'ساؤنڈ باکس',
  statusGreen: 'ٹھیک ہے',
  statusAmber: 'چیک کریں',
  statusRed: 'فوری توجہ',
};

export function getDukanCopy(languageCode?: string): DukanCopySet {
  if (languageCode === 'en') return EN_COPY;
  if (languageCode === 'urdu_script' || languageCode === 'ar') return URDU_SCRIPT_COPY;
  return UR_COPY;
}
