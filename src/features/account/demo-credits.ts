// The Free-account demo wallet. Every new account starts with $5.00 of demo
// credit that is spent on two things only: starting an Automation batch and
// running a premium (VIP) model. Photo editing and free-model background removal
// never touch it. The balance lives on this device; there is no account backend
// or payment path in this build, so this is a transparent demo ledger rather
// than a billable balance.

export const DEMO_CREDIT_STORAGE_KEY = 'remove-bg:demo-credits';
export const DEMO_CREDIT_EVENT = 'remove-bg:demo-credits-changed';

/** $5.00 demo credit granted to every Free account. */
export const DEMO_CREDIT_CENTS = 500;

/** A batch has a small handling fee, on top of the per-image model rate. */
export const AUTOMATION_BATCH_BASE_CENTS = 20;

/** Keeps the local receipt short enough to read inside the profile menu. */
export const DEMO_HISTORY_LIMIT = 8;

/**
 * Spend caps the user can choose in the profile menu. The cap is a total spend
 * ceiling, so $1.00 stops premium runs and batches after one dollar even when
 * the $5.00 balance is still available. $0 pauses spending entirely.
 */
export const DEMO_LIMIT_OPTIONS = [0, 100, 200, 300, 500] as const;

export type DemoSpendCategory = 'automation' | 'model';

export interface DemoHistoryEntry {
  id: string;
  kind: 'charge' | 'refund';
  category: DemoSpendCategory;
  cents: number;
  label: string;
  at: number;
}

export interface DemoAccount {
  version: 1;
  /** Total credit ever granted to this account. */
  initialCents: number;
  balanceCents: number;
  /** Total spend ceiling chosen by the user, never above `initialCents`. */
  limitCents: number;
  automationCents: number;
  modelCents: number;
  /** Newest last. Charges and refunds both appear here. */
  history: DemoHistoryEntry[];
  updatedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function createDemoAccount(now = Date.now()): DemoAccount {
  return {
    version: 1,
    initialCents: DEMO_CREDIT_CENTS,
    balanceCents: DEMO_CREDIT_CENTS,
    limitCents: DEMO_CREDIT_CENTS,
    automationCents: 0,
    modelCents: 0,
    history: [],
    updatedAt: now,
  };
}

function parseHistory(value: unknown): DemoHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: DemoHistoryEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Partial<DemoHistoryEntry>;
    if (
      typeof entry.id !== 'string' ||
      (entry.kind !== 'charge' && entry.kind !== 'refund') ||
      (entry.category !== 'automation' && entry.category !== 'model') ||
      typeof entry.cents !== 'number' ||
      !Number.isFinite(entry.cents) ||
      entry.cents < 0 ||
      typeof entry.label !== 'string' ||
      typeof entry.at !== 'number' ||
      !Number.isFinite(entry.at)
    ) {
      continue;
    }
    entries.push({
      id: entry.id,
      kind: entry.kind,
      category: entry.category,
      cents: Math.round(entry.cents),
      label: entry.label.slice(0, 120),
      at: entry.at,
    });
  }
  return entries.slice(-DEMO_HISTORY_LIMIT);
}

/** Keeps a corrupt or truncated stored record from crashing the menu. */
export function parseDemoAccount(value: unknown): DemoAccount | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<DemoAccount>;
  const cents = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (!cents(candidate.initialCents) || !cents(candidate.balanceCents)) return null;
  if (!cents(candidate.automationCents) || !cents(candidate.modelCents)) return null;
  const initialCents = Math.round(candidate.initialCents);
  const limitCents = cents(candidate.limitCents)
    ? Math.min(Math.round(candidate.limitCents), initialCents)
    : initialCents;
  return {
    version: 1,
    initialCents,
    balanceCents: Math.min(Math.round(candidate.balanceCents), initialCents),
    limitCents,
    automationCents: Math.round(candidate.automationCents),
    modelCents: Math.round(candidate.modelCents),
    history: parseHistory(candidate.history),
    updatedAt: cents(candidate.updatedAt) ? candidate.updatedAt : Date.now(),
  };
}

export function readDemoAccount(storage: StorageLike | null = defaultStorage()): DemoAccount | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(DEMO_CREDIT_STORAGE_KEY);
    return raw ? parseDemoAccount(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeDemoAccount(
  account: DemoAccount,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    storage?.setItem(DEMO_CREDIT_STORAGE_KEY, JSON.stringify(account));
  } catch {
    // A full or disabled localStorage must not block editing; the UI keeps the
    // in-memory copy for the rest of the session and resets to $5 next load.
  }
}

export function loadDemoAccount(
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): DemoAccount {
  const stored = readDemoAccount(storage);
  if (stored) return stored;
  const fresh = createDemoAccount(now);
  writeDemoAccount(fresh, storage);
  return fresh;
}

export function spentCents(account: DemoAccount): number {
  return Math.max(0, account.initialCents - account.balanceCents);
}

/** Credit the user may still spend under both the balance and the manual cap. */
export function availableCreditCents(account: DemoAccount): number {
  const capLeft = Math.max(0, account.limitCents - spentCents(account));
  return Math.max(0, Math.min(account.balanceCents, capLeft));
}

/** Appends one receipt line and keeps the newest entries only. */
function withHistory(
  account: DemoAccount,
  entry: Omit<DemoHistoryEntry, 'id' | 'at'>,
  now: number,
): DemoHistoryEntry[] {
  return [
    ...account.history,
    {
      ...entry,
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      at: now,
    },
  ].slice(-DEMO_HISTORY_LIMIT);
}

export function formatCreditCents(cents: number): string {
  const safe = Math.max(0, Math.round(cents));
  return `$${(safe / 100).toFixed(2)}`;
}

export interface DemoChargeResult {
  ok: boolean;
  /** The amount actually deducted (0 when the balance was short or the cost was 0). */
  chargedCents: number;
  account: DemoAccount;
  reason: string | null;
}

/** Deducts `cents` from the wallet. A short balance or cap spends nothing. */
export function spendDemoCredit(
  account: DemoAccount,
  cents: number,
  category: DemoSpendCategory,
  now = Date.now(),
  label = category === 'automation' ? 'Automation batch' : 'Premium model',
): DemoChargeResult {
  const cost = Math.max(0, Math.round(cents));
  if (cost === 0) return { ok: true, chargedCents: 0, account, reason: null };
  if (cost > account.balanceCents) {
    return {
      ok: false,
      chargedCents: 0,
      account,
      reason: `This costs ${formatCreditCents(cost)} and the demo credit is ${formatCreditCents(account.balanceCents)}.`,
    };
  }
  const available = availableCreditCents(account);
  if (cost > available) {
    return {
      ok: false,
      chargedCents: 0,
      account,
      reason: `This costs ${formatCreditCents(cost)}, but the ${formatCreditCents(account.limitCents)} manual limit leaves ${formatCreditCents(available)}. Raise the limit in the studio menu or use the free model.`,
    };
  }
  const next: DemoAccount = {
    ...account,
    balanceCents: account.balanceCents - cost,
    automationCents: account.automationCents + (category === 'automation' ? cost : 0),
    modelCents: account.modelCents + (category === 'model' ? cost : 0),
    history: withHistory(account, { kind: 'charge', category, cents: cost, label }, now),
    updatedAt: now,
  };
  return { ok: true, chargedCents: cost, account: next, reason: null };
}

/** Adds credit (a top-up or a demo reset). Never negative. */
export function addDemoCredit(account: DemoAccount, cents: number, now = Date.now()): DemoAccount {
  const add = Math.max(0, Math.round(cents));
  if (add === 0) return account;
  // A deliberate lower cap survives a top-up; the default full cap grows with it.
  const cappedDown = account.limitCents < account.initialCents;
  return {
    ...account,
    initialCents: account.initialCents + add,
    balanceCents: account.balanceCents + add,
    limitCents: cappedDown ? account.limitCents : account.initialCents + add,
    updatedAt: now,
  };
}

/** Sets the manual spend ceiling chosen in the studio profile menu. */
export function setDemoLimit(
  cents: number,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): DemoAccount {
  const account = loadDemoAccount(storage, now);
  const limitCents = Math.min(
    account.initialCents,
    Math.max(0, Math.round(Number.isFinite(cents) ? cents : account.initialCents)),
  );
  const next: DemoAccount = { ...account, limitCents, updatedAt: now };
  writeDemoAccount(next, storage);
  announceDemoCredit(next);
  return next;
}

export function resetDemoAccount(now = Date.now()): DemoAccount {
  return createDemoAccount(now);
}

export type DemoChargeOutcome =
  | { ok: true; chargedCents: number; account: DemoAccount }
  | { ok: false; chargedCents: 0; account: DemoAccount; reason: string };

/**
 * The UI-facing charge: reads the stored wallet, deducts the cost, persists and
 * announces the change so the profile menu updates immediately.
 */
export function chargeDemoCredit(
  cents: number,
  category: DemoSpendCategory,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
  label = category === 'automation' ? 'Automation batch' : 'Premium model',
): DemoChargeOutcome {
  const account = loadDemoAccount(storage, now);
  const result = spendDemoCredit(account, cents, category, now, label);
  if (!result.ok) {
    return { ok: false, chargedCents: 0, account, reason: result.reason ?? 'Not enough demo credit.' };
  }
  if (result.chargedCents > 0) {
    writeDemoAccount(result.account, storage);
    announceDemoCredit(result.account);
  }
  return { ok: true, chargedCents: result.chargedCents, account: result.account };
}

/** Returns spent credit (e.g. unprocessed batch images). */
export function refundDemoCredit(
  cents: number,
  category: DemoSpendCategory,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
  label = category === 'automation' ? 'Automation refund' : 'Premium refund',
): DemoAccount {
  const account = loadDemoAccount(storage, now);
  const refund = Math.max(0, Math.round(cents));
  if (refund === 0) return account;
  const next: DemoAccount = {
    ...account,
    balanceCents: Math.min(account.initialCents, account.balanceCents + refund),
    automationCents: Math.max(0, account.automationCents - (category === 'automation' ? refund : 0)),
    modelCents: Math.max(0, account.modelCents - (category === 'model' ? refund : 0)),
    history: withHistory(account, { kind: 'refund', category, cents: refund, label }, now),
    updatedAt: now,
  };
  writeDemoAccount(next, storage);
  announceDemoCredit(next);
  return next;
}

export function announceDemoCredit(account: DemoAccount): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(DEMO_CREDIT_EVENT, { detail: account }));
}

/**
 * The batch quote: a flat handling fee plus the active model's per-image rate.
 * Only images that still need inference are billable; Library items that already
 * have a cut-out are composited as-is for free.
 */
export function automationQuoteCents(
  billableImages: number,
  perImageCents: number,
  baseCents = AUTOMATION_BATCH_BASE_CENTS,
): number {
  const images = Math.max(0, Math.floor(billableImages));
  return Math.max(0, Math.round(baseCents)) + images * Math.max(0, Math.round(perImageCents));
}

/**
 * The batch refund: queued images the run never reached return their per-image
 * rate. When it reached none of them, the handling fee returns too.
 */
export function automationRefundCents(
  unusedImages: number,
  billableImages: number,
  perImageCents: number,
  chargedCents: number,
): number {
  const unused = Math.max(0, Math.floor(unusedImages));
  if (unused === 0) return 0;
  if (unused >= Math.max(0, Math.floor(billableImages))) {
    return Math.max(0, Math.round(chargedCents));
  }
  return unused * Math.max(0, Math.round(perImageCents));
}
