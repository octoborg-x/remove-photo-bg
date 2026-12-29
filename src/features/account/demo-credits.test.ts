import { describe, it, expect } from 'vitest';
import {
  AUTOMATION_BATCH_BASE_CENTS,
  DEMO_CREDIT_CENTS,
  DEMO_CREDIT_STORAGE_KEY,
  DEMO_HISTORY_LIMIT,
  addDemoCredit,
  automationQuoteCents,
  automationRefundCents,
  availableCreditCents,
  chargeDemoCredit,
  createDemoAccount,
  formatCreditCents,
  loadDemoAccount,
  parseDemoAccount,
  readDemoAccount,
  refundDemoCredit,
  setDemoLimit,
  spendDemoCredit,
  spentCents,
  writeDemoAccount,
  type StorageLike,
} from './demo-credits';

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe('demo credit wallet', () => {
  it('grants a new Free account $5.00', () => {
    const account = createDemoAccount(1000);
    expect(DEMO_CREDIT_CENTS).toBe(500);
    expect(account.balanceCents).toBe(500);
    expect(account.initialCents).toBe(500);
    expect(account.automationCents).toBe(0);
    expect(account.modelCents).toBe(0);
    expect(account.limitCents).toBe(500);
    expect(account.history).toEqual([]);
    expect(spentCents(account)).toBe(0);
    expect(availableCreditCents(account)).toBe(500);
    expect(formatCreditCents(account.balanceCents)).toBe('$5.00');
  });

  it('persists the wallet and restores it', () => {
    const storage = memoryStorage();
    const account = loadDemoAccount(storage, 1000);
    expect(readDemoAccount(storage)?.balanceCents).toBe(500);
    const next = { ...account, balanceCents: 350, modelCents: 150 };
    writeDemoAccount(next, storage);
    expect(readDemoAccount(storage)?.balanceCents).toBe(350);
    expect(storage.map.get(DEMO_CREDIT_STORAGE_KEY)).toContain('350');
  });

  it('ignores corrupt stored records and starts fresh', () => {
    const storage = memoryStorage();
    storage.setItem(DEMO_CREDIT_STORAGE_KEY, '{not json');
    expect(readDemoAccount(storage)).toBeNull();
    expect(loadDemoAccount(storage, 1).balanceCents).toBe(500);
    expect(parseDemoAccount({ initialCents: 500, balanceCents: -1 })).toBeNull();
    expect(parseDemoAccount(null)).toBeNull();
  });

  it('migrates a stored wallet without a manual limit or receipt', () => {
    const legacy = {
      version: 1,
      initialCents: 500,
      balanceCents: 460,
      automationCents: 40,
      modelCents: 0,
      updatedAt: 99,
    };
    const parsed = parseDemoAccount(legacy);
    expect(parsed?.limitCents).toBe(500);
    expect(parsed?.history).toEqual([]);
  });

  it('stops spending at the manual limit even with balance left', () => {
    const storage = memoryStorage();
    loadDemoAccount(storage, 10);
    setDemoLimit(50, storage, 20);
    expect(loadDemoAccount(storage).limitCents).toBe(50);
    expect(availableCreditCents(loadDemoAccount(storage))).toBe(50);
    const charge = chargeDemoCredit(40, 'model', storage, 30, 'BiRefNet Lite');
    expect(charge.ok).toBe(true);
    expect(availableCreditCents(charge.account)).toBe(10);
    const blocked = chargeDemoCredit(20, 'model', storage, 40, 'BiRefNet HR');
    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? '' : blocked.reason).toMatch(/manual limit/);
    expect(loadDemoAccount(storage).balanceCents).toBe(460);
  });

  it('keeps a short receipt of charges and refunds', () => {
    const storage = memoryStorage();
    chargeDemoCredit(20, 'automation', storage, 10, 'Batch · 2 images');
    chargeDemoCredit(2, 'model', storage, 20, 'BiRefNet Lite');
    refundDemoCredit(10, 'automation', storage, 30, 'Batch refund · 1 unused');
    const account = loadDemoAccount(storage);
    expect(account.history.map((entry) => `${entry.kind}:${entry.label}`)).toEqual([
      'charge:Batch · 2 images',
      'charge:BiRefNet Lite',
      'refund:Batch refund · 1 unused',
    ]);
    for (let i = 0; i < DEMO_HISTORY_LIMIT + 3; i += 1) {
      chargeDemoCredit(1, 'model', storage, 100 + i, `run ${i}`);
    }
    expect(loadDemoAccount(storage).history).toHaveLength(DEMO_HISTORY_LIMIT);
  });

  it('deducts automation and model spend into separate buckets', () => {
    const account = createDemoAccount();
    const afterAutomation = spendDemoCredit(account, 20, 'automation');
    expect(afterAutomation.ok).toBe(true);
    expect(afterAutomation.account.balanceCents).toBe(480);
    expect(afterAutomation.account.automationCents).toBe(20);
    const afterModel = spendDemoCredit(afterAutomation.account, 10, 'model');
    expect(afterModel.account.balanceCents).toBe(470);
    expect(afterModel.account.modelCents).toBe(10);
    expect(spentCents(afterModel.account)).toBe(30);
  });

  it('refuses a charge that is larger than the balance', () => {
    const account = { ...createDemoAccount(), balanceCents: 5 };
    const result = spendDemoCredit(account, 10, 'model');
    expect(result.ok).toBe(false);
    expect(result.chargedCents).toBe(0);
    expect(result.account.balanceCents).toBe(5);
    expect(result.reason).toMatch(/\$0\.10.*\$0\.05/);
  });

  it('charges and refunds through the UI helpers', () => {
    const storage = memoryStorage();
    const charge = chargeDemoCredit(20, 'automation', storage, 10);
    expect(charge.ok).toBe(true);
    expect(charge.account.balanceCents).toBe(480);
    expect(loadDemoAccount(storage).balanceCents).toBe(480);
    const afterRefund = refundDemoCredit(20, 'automation', storage, 20);
    expect(afterRefund.balanceCents).toBe(500);
    expect(afterRefund.automationCents).toBe(0);
  });

  it('never refunds above the granted credit', () => {
    const account = { ...createDemoAccount(), balanceCents: 490, modelCents: 10 };
    const next = addDemoCredit(account, 0);
    expect(next).toBe(account);
    expect(spendDemoCredit(account, 0, 'model').ok).toBe(true);
    const overRefund = { ...account, balanceCents: 500 };
    const storage = memoryStorage();
    writeDemoAccount(overRefund, storage);
    expect(refundDemoCredit(50, 'model', storage).balanceCents).toBe(500);
  });

  it('quotes a batch as a base fee plus per-image model rates', () => {
    expect(AUTOMATION_BATCH_BASE_CENTS).toBe(20);
    expect(automationQuoteCents(0, 10)).toBe(20);
    expect(automationQuoteCents(5, 0)).toBe(20);
    expect(automationQuoteCents(5, 2)).toBe(30);
    expect(automationQuoteCents(3, 10)).toBe(50);
    expect(automationRefundCents(0, 3, 10, 50)).toBe(0);
    expect(automationRefundCents(1, 3, 0, 20)).toBe(0);
    expect(automationRefundCents(2, 5, 10, 70)).toBe(20);
    expect(automationRefundCents(3, 3, 10, 50)).toBe(50);
    expect(automationRefundCents(5, 5, 0, 20)).toBe(20);
  });
});
