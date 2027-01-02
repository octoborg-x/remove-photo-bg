import { describe, it, expect } from 'vitest';
import {
  ENTITLEMENT_DAYS,
  VIP_PACKS,
  formatPackPrice,
  isVipPackId,
  packModelIds,
  packModelPlans,
  vipPackById,
  vipPackForModel,
} from './packs';
import { VIP_MODELS } from '../models/vip-models';

describe('VIP pack catalogue', () => {
  it('sells three one-time packs at the published prices', () => {
    expect(VIP_PACKS.map((pack) => pack.id)).toEqual([
      'vip_pack_lowest',
      'vip_pack_performance',
      'vip_pack_ultra',
    ]);
    expect(VIP_PACKS.map((pack) => pack.priceCents)).toEqual([499, 799, 999]);
    expect(ENTITLEMENT_DAYS).toBe(30);
  });

  it('covers every VIP model exactly once', () => {
    const sold = VIP_PACKS.flatMap((pack) => pack.modelIds);
    expect(new Set(sold).size).toBe(sold.length);
    expect([...sold].sort()).toEqual(VIP_MODELS.map((model) => model.id).sort());
    for (const model of VIP_MODELS) {
      expect(vipPackForModel(model.id)).toBeDefined();
    }
  });

  it('resolves ids and rejects unknown ones', () => {
    expect(vipPackById('vip_pack_ultra')?.name).toBe('Ultra');
    expect(vipPackById('nope')).toBeUndefined();
    expect(vipPackById(null)).toBeUndefined();
    expect(isVipPackId('vip_pack_lowest')).toBe(true);
    expect(isVipPackId('vip_pack_monthly')).toBe(false);
    expect(packModelIds('vip_pack_performance')).toEqual([
      'birefnet-1024-fp16',
      'ben2-base-fp16',
    ]);
    expect(packModelIds(undefined)).toEqual([]);
  });

  it('maps a pack to the catalogue entries the gate needs', () => {
    const plans = packModelPlans(vipPackById('vip_pack_lowest')!);
    expect(plans).toHaveLength(1);
    expect(plans[0].id).toBe('birefnet-lite-1024-fp16');
    expect(plans[0].weightsBytes).toBeGreaterThan(0);
  });

  it('formats real charges with two decimals', () => {
    expect(formatPackPrice(499)).toBe('$4.99');
    expect(formatPackPrice(799)).toBe('$7.99');
    expect(formatPackPrice(0)).toBe('$0.00');
  });
});
