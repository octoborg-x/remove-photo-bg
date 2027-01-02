import { describe, it, expect } from 'vitest';
import {
  captureResultFromResponse,
  subscriptionFactsFromResource,
  subscriptionRequestBody,
  subscriptionResultFromResponse,
  centsToPayPalAmount,
  invoiceIdFor,
  normalizeWebhookEvent,
  orderRequestBody,
  orderResultFromResponse,
  parseInvoiceId,
  paypalAmountToCents,
} from './paypal-provider';
import type { PayPalOrder } from './types';

const ORDER: PayPalOrder = {
  id: '5O190127TN364715T',
  status: 'COMPLETED',
  purchase_units: [
    {
      reference_id: 'vip_pack_lowest',
      custom_id: 'acct-1234',
      invoice_id: 'acct-1234:vip_pack_lowest',
      amount: { currency_code: 'USD', value: '4.99' },
      payments: {
        captures: [
          {
            id: '3C679366HH908993F',
            status: 'COMPLETED',
            amount: { currency_code: 'USD', value: '4.99' },
            custom_id: 'acct-1234',
            invoice_id: 'acct-1234:vip_pack_lowest',
          },
        ],
      },
    },
  ],
};

describe('PayPal one-time orders', () => {
  it('converts between cents and PayPal decimal amounts', () => {
    expect(centsToPayPalAmount(499)).toBe('4.99');
    expect(centsToPayPalAmount(1000)).toBe('10.00');
    expect(() => centsToPayPalAmount(-1)).toThrow();
    expect(() => centsToPayPalAmount(4.5)).toThrow();
    expect(paypalAmountToCents('4.99')).toBe(499);
    expect(paypalAmountToCents(undefined)).toBe(0);
    expect(paypalAmountToCents('nonsense')).toBe(0);
  });

  it('round-trips the invoice id that attributes a webhook', () => {
    expect(invoiceIdFor('acct-1234', 'vip_pack_ultra')).toBe('acct-1234:vip_pack_ultra');
    expect(parseInvoiceId('acct-1234:vip_pack_ultra')).toEqual({
      userId: 'acct-1234',
      productId: 'vip_pack_ultra',
    });
    expect(parseInvoiceId('')).toEqual({ userId: null, productId: null });
    expect(parseInvoiceId('nocolon')).toEqual({ userId: null, productId: null });
  });

  it('builds a CAPTURE order for exactly one pack', () => {
    const body = orderRequestBody({
      userId: 'acct-1234',
      productId: 'vip_pack_lowest',
      amountCents: 499,
      description: 'Lowest pack',
      returnUrl: 'https://smartcutai.com/?checkout=success',
      cancelUrl: 'https://smartcutai.com/?checkout=cancelled',
    });
    expect(body.intent).toBe('CAPTURE');
    const units = body.purchase_units as Array<Record<string, unknown>>;
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      reference_id: 'vip_pack_lowest',
      custom_id: 'acct-1234',
      invoice_id: 'acct-1234:vip_pack_lowest',
      amount: { currency_code: 'USD', value: '4.99' },
    });
    const context = body.application_context as Record<string, unknown>;
    expect(context.user_action).toBe('PAY_NOW');
    expect(context.shipping_preference).toBe('NO_SHIPPING');
    expect(context.return_url).toBe('https://smartcutai.com/?checkout=success');
  });

  it('reads the approve link out of a created order', () => {
    const result = orderResultFromResponse({
      id: 'ORDER-1',
      status: 'CREATED',
      links: [
        { rel: 'self', href: 'https://api.paypal.com/v2/checkout/orders/ORDER-1' },
        { rel: 'approve', href: 'https://www.paypal.com/checkoutnow?token=ORDER-1' },
      ],
    });
    expect(result).toEqual({
      orderId: 'ORDER-1',
      approveUrl: 'https://www.paypal.com/checkoutnow?token=ORDER-1',
      status: 'CREATED',
    });
    expect(() => orderResultFromResponse({ id: 'ORDER-2', status: 'CREATED' })).toThrow();
  });

  it('turns a captured order into the facts an entitlement needs', () => {
    expect(captureResultFromResponse(ORDER)).toEqual({
      orderId: '5O190127TN364715T',
      captureId: '3C679366HH908993F',
      status: 'COMPLETED',
      amountCents: 499,
      currency: 'USD',
      userId: 'acct-1234',
      productId: 'vip_pack_lowest',
    });
  });

  it('refuses an order that is not completed', () => {
    const pending: PayPalOrder = {
      ...ORDER,
      status: 'APPROVED',
      purchase_units: [
        {
          ...ORDER.purchase_units![0],
          payments: { captures: [{ id: 'CAP', status: 'PENDING' }] },
        },
      ],
    };
    expect(() => captureResultFromResponse(pending)).toThrow(/not completed/);
  });

  it('normalizes a completed capture webhook', () => {
    const payload = JSON.stringify({
      id: 'WH-1',
      event_type: 'PAYMENT.CAPTURE.COMPLETED',
      create_time: '2026-12-01T10:00:00Z',
      resource: {
        id: '3C679366HH908993F',
        status: 'COMPLETED',
        amount: { currency_code: 'USD', value: '7.99' },
        custom_id: 'acct-1234',
        invoice_id: 'acct-1234:vip_pack_performance',
        supplementary_data: { related_ids: { order_id: 'ORDER-9' } },
      },
    });
    const event = normalizeWebhookEvent(payload);
    expect(event).toMatchObject({
      provider: 'paypal',
      type: 'capture.completed',
      eventId: 'WH-1',
      orderId: 'ORDER-9',
      captureId: '3C679366HH908993F',
      userId: 'acct-1234',
      productId: 'vip_pack_performance',
      amountCents: 799,
      currency: 'USD',
    });
  });

  it('builds a subscription checkout for the monthly tier', () => {
    const body = subscriptionRequestBody({
      userId: 'acct-1234',
      planId: 'P-12345',
      returnUrl: 'https://smartcutai.com/?checkout=success&plan=monthly',
      cancelUrl: 'https://smartcutai.com/?checkout=cancelled',
    });
    expect(body.plan_id).toBe('P-12345');
    expect(body.custom_id).toBe('acct-1234');
    const context = body.application_context as Record<string, unknown>;
    expect(context.user_action).toBe('SUBSCRIBE_NOW');
    expect(context.return_url).toBe('https://smartcutai.com/?checkout=success&plan=monthly');

    const result = subscriptionResultFromResponse({
      id: 'I-SUB1',
      status: 'APPROVAL_PENDING',
      links: [{ rel: 'approve', href: 'https://www.paypal.com/webapps/billing/subscriptions?ba_token=I-SUB1' }],
    });
    expect(result.subscriptionId).toBe('I-SUB1');
    expect(result.approveUrl).toContain('ba_token=I-SUB1');
    expect(() => subscriptionResultFromResponse({ id: 'I-SUB2', status: 'APPROVAL_PENDING' })).toThrow();
  });

  it('reads the paid period out of a subscription webhook', () => {
    const facts = subscriptionFactsFromResource({
      id: 'I-SUB1',
      status: 'ACTIVE',
      custom_id: 'acct-1234',
      billing_info: { next_billing_time: '2027-02-01T00:00:00Z' },
    });
    expect(facts.subscriptionId).toBe('I-SUB1');
    expect(facts.userId).toBe('acct-1234');
    expect(facts.status).toBe('ACTIVE');
    expect(facts.currentPeriodEnd).toBe(Date.parse('2027-02-01T00:00:00Z'));

    const cancelled = normalizeWebhookEvent(
      JSON.stringify({
        id: 'WH-4',
        event_type: 'BILLING.SUBSCRIPTION.CANCELLED',
        create_time: '2027-01-02T00:00:00Z',
        resource: { id: 'I-SUB1', status: 'CANCELLED', custom_id: 'acct-1234' },
      }),
    );
    expect(cancelled.type).toBe('subscription.cancelled');
    expect(cancelled.subscriptionId).toBe('I-SUB1');
    expect(cancelled.subscriptionStatus).toBe('CANCELLED');
  });

  it('normalizes an approved order and ignores unrelated events', () => {
    const approved = normalizeWebhookEvent(
      JSON.stringify({
        id: 'WH-2',
        event_type: 'CHECKOUT.ORDER.APPROVED',
        create_time: '2026-12-01T10:00:00Z',
        resource: {
          id: 'ORDER-2',
          status: 'APPROVED',
          purchase_units: [
            {
              reference_id: 'vip_pack_ultra',
              custom_id: 'acct-9',
              invoice_id: 'acct-9:vip_pack_ultra',
              amount: { currency_code: 'USD', value: '9.99' },
            },
          ],
        },
      }),
    );
    expect(approved.type).toBe('order.approved');
    expect(approved.orderId).toBe('ORDER-2');
    expect(approved.productId).toBe('vip_pack_ultra');
    expect(approved.amountCents).toBe(999);

    const ignored = normalizeWebhookEvent(
      JSON.stringify({
        id: 'WH-3',
        event_type: 'CUSTOMER.DISPUTE.CREATED',
        create_time: '2026-12-01T10:00:00Z',
        resource: {},
      }),
    );
    expect(ignored.type).toBe('ignored');
  });
});
