export type SubscriptionTierName =
  | 'FREE_DUKAN'
  | 'DUKAN_PLUS'
  | 'WHOLESALE'
  | 'BUSINESS_PRO'
  | 'ENTERPRISE';

export interface PlanEntitlements {
  tier: SubscriptionTierName;
  displayName: string;
  maxUsers: number;
  maxChannels: number;
  maxAiRules: number;
  maxKnowledgeDocs: number;
  maxMonthlyOrders: number;
  monthlyAiBudgetUsd: number;
  maxStorageMb: number;
  customParchiBranding: boolean;
}

export const PLAN_ENTITLEMENTS: Record<SubscriptionTierName, PlanEntitlements> = {
  FREE_DUKAN: {
    tier: 'FREE_DUKAN',
    displayName: 'Free Dukan',
    maxUsers: 2,
    maxChannels: 2,
    maxAiRules: 3,
    maxKnowledgeDocs: 5,
    maxMonthlyOrders: 150,
    monthlyAiBudgetUsd: 2,
    maxStorageMb: 250,
    customParchiBranding: false,
  },
  DUKAN_PLUS: {
    tier: 'DUKAN_PLUS',
    displayName: 'Dukan Plus',
    maxUsers: 5,
    maxChannels: 4,
    maxAiRules: 15,
    maxKnowledgeDocs: 25,
    maxMonthlyOrders: 2000,
    monthlyAiBudgetUsd: 15,
    maxStorageMb: 2048,
    customParchiBranding: true,
  },
  WHOLESALE: {
    tier: 'WHOLESALE',
    displayName: 'Wholesale & Mandi',
    maxUsers: 12,
    maxChannels: 6,
    maxAiRules: 30,
    maxKnowledgeDocs: 50,
    maxMonthlyOrders: 10000,
    monthlyAiBudgetUsd: 35,
    maxStorageMb: 5120,
    customParchiBranding: true,
  },
  BUSINESS_PRO: {
    tier: 'BUSINESS_PRO',
    displayName: 'Business Pro',
    maxUsers: 25,
    maxChannels: 10,
    maxAiRules: 100,
    maxKnowledgeDocs: 200,
    maxMonthlyOrders: 25000,
    monthlyAiBudgetUsd: 100,
    maxStorageMb: 20480,
    customParchiBranding: true,
  },
  ENTERPRISE: {
    tier: 'ENTERPRISE',
    displayName: 'Agency / Enterprise',
    maxUsers: 250,
    maxChannels: 10,
    maxAiRules: 500,
    maxKnowledgeDocs: 2000,
    maxMonthlyOrders: 500000,
    monthlyAiBudgetUsd: 1000,
    maxStorageMb: 204800,
    customParchiBranding: true,
  },
};

export function getPlanEntitlements(tier: string): PlanEntitlements {
  return PLAN_ENTITLEMENTS[tier as SubscriptionTierName] ?? PLAN_ENTITLEMENTS.FREE_DUKAN;
}

export interface BillingProviderAdapter {
  readonly providerName: string;
  readonly configured: boolean;
  createCheckoutSession(params: { workspaceId: string; targetTier: SubscriptionTierName; returnUrl: string }): Promise<{
    supported: boolean;
    checkoutUrl?: string;
    message: string;
  }>;
  verifyWebhook(rawBody: string | Buffer, signature: string | undefined): boolean;
}

export class ManualPilotBillingAdapter implements BillingProviderAdapter {
  readonly providerName = 'manual_pilot_admin';
  readonly configured = false;

  async createCheckoutSession(params: { workspaceId: string; targetTier: SubscriptionTierName; returnUrl: string }) {
    return {
      supported: false,
      message: `No automated payment gateway configured. Pilot plan upgrade to ${params.targetTier} is managed manually via Platform Super Admin (no payment simulated).`,
    };
  }

  verifyWebhook(): boolean {
    return false;
  }
}
