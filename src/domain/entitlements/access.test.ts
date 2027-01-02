import { describe, it, expect } from 'vitest';
import {
  activeModelIds,
  activeSubscription,
  activePackIds,
  automationUnlocked,
  canDownloadModel,
  entitlementSummary,
  grantingEntitlement,
  modelAccess,
  type EntitlementRow,
  type ModelGrant,
  type SubscriptionRow,
} from './access';

const NOW = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function row(overrides: Partial<EntitlementRow> = {}): EntitlementRow {
  return {
    id: 'ent-1',
    userId: 'acct-1',
    paypalOrderId: 'ORDER-1',
    product: 'vip_pack_lowest',
    amountCents: 499,
    capturedAt: NOW - DAY,
    expiresAt: NOW + 29 * DAY,
    grantedAt: null,
    status: 'active',
    ...overrides,
  };
}

const noGrants: ModelGrant[] = [];

describe('entitlement access rules', () => {
  it('grants the pack models while the purchase is live', () => {
    const rows = [row()];
    expect(activeModelIds(rows, NOW)).toEqual(['birefnet-lite-1024-fp16']);
    expect(activePackIds(rows, NOW)).toEqual(['vip_pack_lowest']);
    expect(canDownloadModel(rows, noGrants, 'birefnet-lite-1024-fp16', NOW)).toBe(true);
    expect(modelAccess(rows, noGrants, 'birefnet-lite-1024-fp16', NOW)).toBe('active');
  });

  it('does not grant a model from a pack that was not bought', () => {
    const rows = [row()];
    expect(canDownloadModel(rows, noGrants, 'birefnet-hr-matting-fp16', NOW)).toBe(false);
    expect(modelAccess(rows, noGrants, 'birefnet-hr-matting-fp16', NOW)).toBe('none');
  });

  it('stops new acquisitions after expiry', () => {
    const rows = [row({ expiresAt: NOW - 1 })];
    expect(activeModelIds(rows, NOW)).toEqual([]);
    expect(canDownloadModel(rows, noGrants, 'birefnet-lite-1024-fp16', NOW)).toBe(false);
  });

  it('keeps an already-received model downloadable forever', () => {
    const rows = [row({ expiresAt: NOW - 1, grantedAt: NOW - 2 * DAY })];
    const grants: ModelGrant[] = [
      { userId: 'acct-1', modelId: 'birefnet-lite-1024-fp16', grantedAt: NOW - 2 * DAY },
    ];
    expect(canDownloadModel(rows, grants, 'birefnet-lite-1024-fp16', NOW)).toBe(true);
    expect(modelAccess(rows, grants, 'birefnet-lite-1024-fp16', NOW)).toBe('granted');
    // A grant is per model: it does not unlock the rest of the catalogue.
    expect(canDownloadModel(rows, grants, 'ben2-base-fp16', NOW)).toBe(false);
  });

  it('ignores refunded purchases for new downloads but not for Automation', () => {
    const rows = [row({ status: 'refunded' })];
    expect(canDownloadModel(rows, noGrants, 'birefnet-lite-1024-fp16', NOW)).toBe(false);
    expect(automationUnlocked(rows)).toBe(true);
  });

  it('unlocks Automation permanently, and only with a purchase', () => {
    expect(automationUnlocked([])).toBe(false);
    expect(automationUnlocked([row({ expiresAt: NOW - DAY })])).toBe(true);
    expect(automationUnlocked([row({ status: 'revoked' })])).toBe(false);
  });

  it('points at the entitlement that should record a download', () => {
    const live = row();
    expect(grantingEntitlement([live], noGrants, 'birefnet-lite-1024-fp16', NOW)).toBe(live);
    expect(grantingEntitlement([live], noGrants, 'ben2-base-fp16', NOW)).toBeNull();
  });

  it('grants every pack while the monthly tier is paid up', () => {
    const subs: SubscriptionRow[] = [
      {
        userId: 'acct-1',
        providerSubscriptionId: 'I-SUB1',
        status: 'ACTIVE',
        currentPeriodEnd: NOW + 10 * DAY,
      },
    ];
    expect(activeSubscription(subs, NOW)).not.toBeNull();
    expect(activeModelIds([], NOW, subs)).toContain('birefnet-hr-matting-fp16');
    expect(canDownloadModel([], noGrants, 'ben2-base-fp16', NOW, subs)).toBe(true);
    expect(automationUnlocked([], subs, NOW)).toBe(true);
    const summary = entitlementSummary('acct-1', [], noGrants, NOW, subs);
    expect(summary.subscription).toBe(true);
    expect(summary.subscriptionUntil).toBe(NOW + 10 * DAY);
    expect(summary.purchases).toBe(0);
  });

  it('stops granting new packs when the subscription lapses or is cancelled', () => {
    const lapsed: SubscriptionRow[] = [
      {
        userId: 'acct-1',
        providerSubscriptionId: 'I-SUB1',
        status: 'ACTIVE',
        currentPeriodEnd: NOW - DAY,
      },
    ];
    expect(canDownloadModel([], noGrants, 'ben2-base-fp16', NOW, lapsed)).toBe(false);
    expect(automationUnlocked([], lapsed, NOW)).toBe(false);
    const cancelled: SubscriptionRow[] = [
      { ...lapsed[0], currentPeriodEnd: NOW + DAY, status: 'CANCELLED' },
    ];
    expect(canDownloadModel([], noGrants, 'ben2-base-fp16', NOW, cancelled)).toBe(false);
    // A model already downloaded under the subscription keeps working.
    const grants: ModelGrant[] = [
      { userId: 'acct-1', modelId: 'ben2-base-fp16', grantedAt: NOW - 40 * DAY },
    ];
    expect(canDownloadModel([], grants, 'ben2-base-fp16', NOW, cancelled)).toBe(true);
  });

  it('summarizes what the Studio needs in one response', () => {
    const rows = [
      row({ id: 'a', product: 'vip_pack_lowest', expiresAt: NOW + DAY }),
      row({ id: 'b', product: 'vip_pack_ultra', expiresAt: NOW - DAY }),
    ];
    const grants: ModelGrant[] = [
      { userId: 'acct-1', modelId: 'birefnet-hr-matting-fp16', grantedAt: NOW - DAY },
    ];
    const summary = entitlementSummary('acct-1', rows, grants, NOW);
    expect(summary).toEqual({
      userId: 'acct-1',
      automation: true,
      packs: ['vip_pack_lowest'],
      models: ['birefnet-lite-1024-fp16'],
      grantedModels: ['birefnet-hr-matting-fp16'],
      activeUntil: NOW + DAY,
      purchases: 2,
      subscription: false,
      subscriptionUntil: null,
    });
  });
});
