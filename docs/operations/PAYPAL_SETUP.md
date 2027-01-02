# PayPal setup — manual Dashboard checklist

Everything the code needs from PayPal is configured in the PayPal Dashboard and
in Worker secrets. This page is the checklist; nothing here can be automated from
the repository.

Two products share one merchant account:

| Product | PayPal primitive | Price | Grants |
|---|---|---|---|
| Lowest / Performance / Ultra | Orders API (`CAPTURE` intent) | $4.99 / $7.99 / $9.99 once | That pack's models for 30 days of new downloads; already-downloaded models forever; Automation unlocked |
| Studio Monthly | Subscriptions API (one billing plan) | $19.00 / month | Every pack while the subscription is paid up |

Prices live in `src/domain/pricing/packs.ts` (`VIP_PACKS`, `STUDIO_MONTHLY`).
Changing a price there changes what the Worker charges, so the Dashboard product
descriptions must be updated to match.

## 1. Business account

- [ ] A PayPal **Business** account (a personal account cannot take API payments).
- [ ] Business verified: bank account or card confirmed. Sandbox works without this.
- [ ] Country/currency: the account can receive **USD**. `PAYPAL_CURRENCY` is
      fixed at USD in the adapter (`src/adapters/billing/paypal-provider.ts`).
- [ ] Business name, logo and support email set — they appear on the checkout page.

## 2. API credentials

1. [ ] Open <https://developer.paypal.com/dashboard/applications>.
2. [ ] **Sandbox** → *Create App* → note the **Client ID** and **Secret**.
3. [ ] **Live** → *Create App* → note the **Client ID** and **Secret**.
4. [ ] Store them as Worker secrets (never in the repo):

```bash
npx wrangler secret put PAYPAL_CLIENT_ID       # live app
npx wrangler secret put PAYPAL_CLIENT_SECRET   # live app
npx wrangler secret put PAYPAL_ENVIRONMENT     # "production"
```

For the preview Worker use the sandbox credentials and `PAYPAL_ENVIRONMENT=sandbox`.

## 3. Webhook

The webhook is the safety net for a buyer who closes the tab between approval and
capture, and the only source of subscription renewals.

1. [ ] Same app page → **Webhooks** → *Add Webhook*.
2. [ ] URL: `https://<your-origin>/api/webhooks/paypal`.
3. [ ] Tick these events:
   - `CHECKOUT.ORDER.APPROVED`
   - `PAYMENT.CAPTURE.COMPLETED`
   - `PAYMENT.CAPTURE.DENIED`
   - `PAYMENT.CAPTURE.REFUNDED`
   - `BILLING.SUBSCRIPTION.ACTIVATED`
   - `BILLING.SUBSCRIPTION.UPDATED`
   - `BILLING.SUBSCRIPTION.CANCELLED`
   - `BILLING.SUBSCRIPTION.EXPIRED`
   - `BILLING.SUBSCRIPTION.SUSPENDED`
4. [ ] Copy the **Webhook ID** (not the URL) and store it:

```bash
npx wrangler secret put PAYPAL_WEBHOOK_ID
```

The Worker calls `/v1/notifications/verify-webhook-signature` on every delivery
and rejects anything PayPal does not confirm. An unverified delivery is a 400, so
PayPal retries it — that is intended.

## 4. Monthly plan (Studio Monthly)

Subscriptions need a **product** and a **plan** created in the Dashboard; the API
cannot invent them per checkout.

1. [ ] <https://developer.paypal.com/dashboard/products> → *Products* → *New Product*.
   - Name: `SmartCutAI Studio`
   - Type: **Service**
   - Category: *Software* (or the closest available)
2. [ ] Inside the product → *Plans* → *Add Plan*.
   - Name: `Studio Monthly`
   - Billing cycle: **Monthly**, fixed price **$19.00 USD**
   - No trial, no setup fee
   - Keep "auto-renew" on; leave the plan **Active**
3. [ ] Copy the plan id (`P-XXXXXXXXXXXXXXXX`) and store it:

```bash
npx wrangler secret put PAYPAL_PLAN_ID
```

The plan id is not a secret in the cryptographic sense, but it is deployment
configuration, so it lives with the other secrets. Without it,
`POST /api/v1/checkout/subscription` answers `503` and the monthly button reports
"not available"; the one-time packs keep working.

## 5. Sandbox test run

1. [ ] `PAYPAL_ENVIRONMENT=sandbox` and sandbox credentials on the preview Worker.
2. [ ] Create a sandbox **Personal** buyer at
      <https://developer.paypal.com/dashboard/accounts>.
3. [ ] Open the landing page, click a pack, approve as the sandbox buyer.
4. [ ] Confirm in D1 that a row landed:

```bash
npx wrangler d1 execute smartcutai-db --remote --command \
  "SELECT product, amount_cents, status FROM entitlements ORDER BY captured_at DESC LIMIT 5"
```

5. [ ] Open the Studio → Engine controls → pick the pack. The model downloads from
      `/api/v1/models/<id>/file` and the Automation tab unlocks.
6. [ ] Refund the sandbox capture in the Dashboard → the webhook flips the row to
      `refunded` and a fresh download is refused.

## 6. Money and taxes

- [ ] Payout account configured (Dashboard → *Money* → *Bank accounts*).
- [ ] Tax settings reviewed for your jurisdiction. PayPal handles VAT/GST
      collection only if you enable it in the Dashboard; the app does not.
- [ ] Refund policy written and linked from the pricing card. The code path is
      `PAYMENT.CAPTURE.REFUNDED` → `status = 'refunded'` → no new downloads.
- [ ] Chargeback policy: `PAYMENT.CAPTURE.DENIED` → `status = 'revoked'`, which
      also removes the Automation perk for that account.

## What this identity is (and is not)

The account id is a random UUID generated per browser and kept in
`localStorage` (`remove-bg:account-id`). It travels in the `X-Account-Id` header.
That means:

- It is **not** authentication. Anyone can send any id they like, so the gate
  protects against casual sharing of model URLs, not a determined attacker.
- A cleared browser or a new device is a new account. The "Load model from file"
  picker exists for exactly that case: the buyer re-installs the pack they already
  paid for from a file on disk.
- Adding real sessions (email magic link, or PayPal login as the identity) is the
  next step before prices go up; the D1 schema already keys everything by
  `user_id`, so it is a swap of the id source, not a redesign.
