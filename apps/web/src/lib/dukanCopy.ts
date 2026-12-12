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

export function getDukanCopy(languageCode?: string): DukanCopySet {
  return languageCode === 'en' ? EN_COPY : UR_COPY;
}
