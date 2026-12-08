/** Pricing domain - pure logic for pricing calculations */

import type { PricingTier } from '../models';

/** Calculate price with discount */
export function calculatePrice(tier: PricingTier, period: 'monthly' | 'yearly'): number {
  const basePrice = period === 'yearly' ? tier.priceYearly : tier.priceMonthly;
  return basePrice;
}

/** Format price for display */
export function formatPrice(price: number, currency = 'USD', locale = 'en-US'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: price % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(price);
}

/** Get savings percentage for yearly vs monthly */
export function getYearlySavings(tier: PricingTier): number {
  const monthlyTotal = tier.priceMonthly * 12;
  const yearlyPrice = tier.priceYearly;
  if (monthlyTotal <= 0) return 0;
  return Math.round(((monthlyTotal - yearlyPrice) / monthlyTotal) * 100);
}

/** Compare tiers for feature matrix */
export function compareTiers(tiers: PricingTier[]): Record<string, Record<string, boolean | string>> {
  const features = new Set<string>();
  tiers.forEach(t => t.features.forEach(f => features.add(f)));
  
  const matrix: Record<string, Record<string, boolean | string>> = {};
  
  for (const feature of features) {
    for (const tier of tiers) {
      if (!matrix[feature]) matrix[feature] = {};
      matrix[feature][tier.id] = tier.features.includes(feature);
    }
  }
  
  return matrix;
}

/** Get upgrade path from current tier */
export function getUpgradePath(currentTierId: string, allTiers: PricingTier[]): PricingTier | undefined {
  const currentIndex = allTiers.findIndex(t => t.id === currentTierId);
  if (currentIndex >= 0 && currentIndex < allTiers.length - 1) {
    return allTiers[currentIndex + 1];
  }
  return undefined;
}