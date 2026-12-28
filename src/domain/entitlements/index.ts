/** Entitlements domain - pure logic for tier-based access control */

import type { Entitlement, PricingTier } from '../models';

/** Free tier entitlement */
export const FREE_ENTITLEMENT: Entitlement = {
  tier: 'free',
  batchLimit: Number.POSITIVE_INFINITY,
  concurrentJobs: 1,
  models: ['birefnet-lite-engine-512-int8-fp16'],
};

/** VIP tier entitlement (when implemented) */
export const VIP_ENTITLEMENT: Entitlement = {
  tier: 'vip',
  batchLimit: Number.POSITIVE_INFINITY,
  concurrentJobs: 1,
  models: ['birefnet-lite-engine-512-int8-fp16'], // Add premium models here
};

/** Get entitlement for tier */
export function getEntitlement(tier: 'free' | 'vip'): Entitlement {
  switch (tier) {
    case 'vip':
      return VIP_ENTITLEMENT;
    case 'free':
    default:
      return FREE_ENTITLEMENT;
  }
}

/** Check if model is available for tier */
export function isModelAvailable(entitlement: Entitlement, modelId: string): boolean {
  return entitlement.models.includes(modelId);
}

/** Check if batch size is within limits */
export function checkBatchSize(entitlement: Entitlement, count: number): { allowed: boolean; max: number } {
  return {
    allowed: count <= entitlement.batchLimit,
    max: entitlement.batchLimit,
  };
}

/** Pricing tiers configuration */
export const PRICING_TIERS: PricingTier[] = [
  {
    id: 'free',
    name: 'Free',
    priceMonthly: 0,
    priceYearly: 0,
    features: [
      'Single image background removal',
      'In-browser inference (no upload)',
      'Transparent PNG export',
      'Crop, resize, retouch tools',
      'Session library (12 images)',
      'Smart Scenes compositing',
      'Social media export presets',
      'Unlimited batch processing',
    ],
    models: ['birefnet-lite-engine-512-int8-fp16'],
    batchLimit: Number.POSITIVE_INFINITY,
  },
  {
    id: 'vip',
    name: 'VIP',
    priceMonthly: 9.99,
    priceYearly: 99.99,
    features: [
      'Everything in Free',
      'Unlimited batch processing',
      'Priority model access',
      'Advanced refinement models',
      'Cloud export & sharing',
      'API access (coming soon)',
    ],
    models: ['birefnet-lite-engine-512-int8-fp16'], // Premium models added here
    batchLimit: Number.POSITIVE_INFINITY,
  },
];

/** Get pricing tier by ID */
export function getPricingTier(id: string): PricingTier | undefined {
  return PRICING_TIERS.find(t => t.id === id);
}