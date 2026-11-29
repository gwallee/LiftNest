# World of Great Wonders — web store

A standalone store for [WorldOfGreatWonders](https://www.etsy.com/shop/WorldOfGreatWonders) that takes its own payments, costs $0/month to run, and keeps Etsy as a second channel.

- `site/` — static storefront (plain HTML/CSS/JS, no build step). Products and the riser configurator render from `site/products.json`.
- `worker/` — Cloudflare Worker that serves `site/` and the `/api/*` routes: Stripe Checkout sessions, the Stripe webhook that records orders, and the public catalog/discount endpoints.

**What it connects to**

| Service | Used for | Cost |
| --- | --- | --- |
| [Cloudflare Workers](https://workers.cloudflare.com) + static assets + KV | Hosting the site, the API, and the order log | Free tier (100k requests/day) |
| [Stripe Checkout](https://stripe.com/payments/checkout) | Payment page, cards, Apple Pay, Google Pay, promo codes, coupons, receipts | 2.9% + 30¢ per sale, no monthly fee |
| [Resend](https://resend.com) (optional) | Email you when an order comes in | Free tier (3,000/month) |
| Etsy | "Shop on Etsy instead" link on each product. Listing/stock sync is a later step (see the handoff doc). | — |

Prices are read only from `site/products.json` on the server. Anything the browser sends about money is ignored.

## Run it locally

```bash
cd worker
npm install
cp .dev.vars.example .dev.vars   # put a Stripe *test* key in it
npm run dev                      # http://localhost:8787
```

`npm test` runs the pricing, discount, and webhook-signature tests. `npm run check` typechecks.

## Deploy (first time, about 30 minutes)

1. **Stripe.** Create an account at stripe.com, add the business details and bank account. In *Settings → Payment methods* turn on Apple Pay and Google Pay. Copy the secret key from *Developers → API keys*.
2. **Cloudflare.** `npx wrangler login`, then create the order store and paste its id into `worker/wrangler.toml`:
   ```bash
   cd worker
   npx wrangler kv namespace create ORDERS
   ```
3. **Secrets.**
   ```bash
   npx wrangler secret put STRIPE_SECRET_KEY
   npx wrangler secret put STRIPE_WEBHOOK_SECRET   # after step 5; put a placeholder for now
   npx wrangler secret put RESEND_API_KEY          # optional
   ```
   Set `ORDER_EMAIL_TO` / `ORDER_EMAIL_FROM` in `wrangler.toml` if you want order emails.
4. **Deploy.** `npm run deploy` prints the `*.workers.dev` URL. The site and API are live there.
5. **Webhook.** In Stripe *Developers → Webhooks* add an endpoint `https://<your-url>/api/stripe-webhook` for the event `checkout.session.completed`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET` and deploy again.
6. **Test.** Place a $1 order with a real card, confirm the order appears in KV (*Workers & Pages → KV → ORDERS*) and the email arrives, then refund it in Stripe.
7. **Domain (optional).** Buy one at Cloudflare Registrar, then in the Worker's *Settings → Domains & Routes* add it as a custom domain. Nothing in the code changes; URLs are derived from the request origin.

## Day-to-day

### Edit products and the configurator
Everything buyers can pick is in `site/products.json`. Each product has `options`, each option has `values`, and each value can carry a `price_delta_cents`. Add a value and it appears as a chip; give it a delta and the price updates live and is enforced server-side. Set `compare_at_cents` to show a strike-through sale price. Set `quantity` to a number for stocked items (`null` = made to order). Deploy to publish.

### Discounts
Three ways, all free:

1. **Promo codes buyers type in.** Stripe Dashboard → *Products → Coupons* → create a coupon, then *Promotion codes* → create a code (e.g. `WELCOME10`). The code box is already on the Stripe payment page. No deploy needed.
2. **Automatic discounts** (e.g. 10% off 2 or more sets). Create a coupon in Stripe, then add a rule to `site/discounts.json` with its coupon id, `min_qty` / `min_subtotal_cents` / `skus` / `starts` / `ends`, and `active: true`. The site shows the rule's label to buyers and the Worker applies the coupon at checkout. Deploy to publish.
3. **Sale prices.** Set `compare_at_cents` higher than `price_cents` on a product.

Stripe does not allow an automatic coupon and a typed promo code on the same checkout, so when an automatic rule matches, the promo-code box is not shown.

### Orders
Each paid checkout is stored in the `ORDERS` KV namespace as `order:<session id>` with the configuration, notes, shipping address and totals, and emailed to `ORDER_EMAIL_TO`. Stripe's dashboard remains the place for refunds and receipts. Ship with [Pirate Ship](https://www.pirateship.com) for commercial USPS rates.

### Sales tax
`STRIPE_AUTOMATIC_TAX = "true"` turns on Stripe Tax (0.5% per transaction). For a flat Texas rate instead, create a Tax Rate in Stripe and put its id in `STRIPE_TAX_RATE_ID`. Leave both empty for no tax.

## Still open (from the handoff doc)
- Domain name
- Flat Texas tax vs Stripe Tax
- Real product photos: replace the SVG placeholders in `site/img/`
- Shipping prices in `products.json` are placeholders ($5.99 / $9.99); set them to real USPS rates
- Contact email in `products.json`
- Etsy listing and stock sync (needs an Etsy Seller App; see the handoff doc)
