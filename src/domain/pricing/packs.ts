// VIP pricing: three one-time packs plus one flat monthly tier.
//
// A one-time pack is a single PayPal order that grants the pack's model(s) to the
// account permanently (see entitlements/access.ts) and unlocks the Automation
// tab. The monthly tier grants every pack while the subscription is live. There
// is no per-image charge: inference runs in the buyer's browser, so there is no
// marginal compute cost to meter.

import { VIP_MODELS, type VipModelPlan } from '../models/vip-models';

export type VipPackId = 'vip_pack_lowest' | 'vip_pack_performance' | 'vip_pack_ultra';

export interface VipPack {
  id: VipPackId;
  name: string;
  /** One-time price in US cents. */
  priceCents: number;
  modelIds: string[];
  blurb: string;
}

/** How long a fresh purchase stays "active" for new acquisitions. Downloads of a
 *  model already granted survive expiry; see entitlements/access.ts. */
export const ENTITLEMENT_DAYS = 30;

export const ENTITLEMENT_TTL_MS = ENTITLEMENT_DAYS * 24 * 60 * 60 * 1000;

export const VIP_PACKS: readonly VipPack[] = [
  {
    id: 'vip_pack_lowest',
    name: 'Lowest',
    priceCents: 499,
    modelIds: ['birefnet-lite-1024-fp16'],
    blurb: 'BiRefNet Lite at 1024² — the fastest premium cut-out.',
  },
  {
    id: 'vip_pack_performance',
    name: 'Performance',
    priceCents: 799,
    modelIds: ['birefnet-1024-fp16', 'ben2-base-fp16'],
    blurb: 'BiRefNet General and BEN2 Base at 1024² — two performance packs.',
  },
  {
    id: 'vip_pack_ultra',
    name: 'Ultra',
    priceCents: 999,
    modelIds: ['birefnet-hr-matting-fp16'],
    blurb: 'BiRefNet HR Matting at 2048² — fine hair and glass.',
  },
];

export function vipPackById(id: string | null | undefined): VipPack | undefined {
  return id ? VIP_PACKS.find((pack) => pack.id === id) : undefined;
}

export function isVipPackId(id: unknown): id is VipPackId {
  return typeof id === 'string' && VIP_PACKS.some((pack) => pack.id === id);
}

/** The pack that sells a model. Every VIP model belongs to exactly one pack. */
export function vipPackForModel(modelId: string | null | undefined): VipPack | undefined {
  if (!modelId) return undefined;
  return VIP_PACKS.find((pack) => pack.modelIds.includes(modelId));
}

/** Models a purchase of `productId` grants, or an empty list for a non-pack. */
export function packModelIds(productId: string | null | undefined): string[] {
  return vipPackById(productId)?.modelIds ?? [];
}

/** `$4.99` — always two decimals, because these are real one-time charges. */
export function formatPackPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** The catalogue entry a pack sells, for the download gate's R2 key and size. */
export function packModelPlans(pack: VipPack): VipModelPlan[] {
  return pack.modelIds
    .map((id) => VIP_MODELS.find((model) => model.id === id))
    .filter((model): model is VipModelPlan => model !== undefined);
}

/** The flat monthly tier. It grants every pack while the subscription is live;
 *  cancelling stops new downloads and leaves already-granted models working. */
export interface StudioPlan {
  id: 'studio_monthly';
  name: string;
  priceCents: number;
  interval: 'month';
  blurb: string;
}

export const STUDIO_MONTHLY: StudioPlan = {
  id: 'studio_monthly',
  name: 'Studio Monthly',
  priceCents: 1900,
  interval: 'month',
  blurb: 'Every VIP pack, plus new packs while you are subscribed.',
};

/** Anything a buyer can click: a one-time pack or the monthly tier. */
export type CheckoutProductId = VipPackId | StudioPlan['id'];

export function isCheckoutProductId(id: unknown): id is CheckoutProductId {
  return isVipPackId(id) || id === STUDIO_MONTHLY.id;
}

/** Models a product grants while it is active. The monthly tier grants all. */
export function productModelIds(productId: string | null | undefined): string[] {
  if (productId === STUDIO_MONTHLY.id) return VIP_MODELS.map((model) => model.id);
  return packModelIds(productId);
}
