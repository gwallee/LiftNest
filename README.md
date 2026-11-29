# World of Great Wonders — web store

A standalone store for [WorldOfGreatWonders](https://www.etsy.com/shop/WorldOfGreatWonders) that takes its own payments, costs $0/month to run, and keeps Etsy as a second channel.

- `site/` — single-page storefront (plain HTML/CSS/JS, no build step): sale bar, hero, the riser configurator with a live order summary, fit notes, how to measure, FAQ. Everything the configurator offers (riser types, base and height ranges with prices, colors, extras, shipping, limits) comes from `site/risers.json`.
- `worker/` — Cloudflare Worker that serves `site/` and the `/api/*` routes: Stripe Checkout sessions, the Stripe webhook that records orders, and the public catalog/discount endpoints.

**What it connects to**

| Service | Used for | Cost |
| --- | --- | --- |
| [Cloudflare Workers](https://workers.cloudflare.com) + static assets + KV | Hosting the site, the API, and the order log | Free tier (100k requests/day) |
| [Stripe Checkout](https://stripe.com/payments/checkout) | Payment page, cards, Apple Pay, Google Pay, promo codes, coupons, receipts | 2.9% + 30¢ per sale, no monthly fee |
| [Resend](https://resend.com) (optional) | Email you when an order comes in | Free tier (3,000/month) |
| Etsy | "Shop on Etsy instead" link on each product. Listing/stock sync is a later step (see the handoff doc). | — |

Prices are read only from `site/risers.json` on the server. Anything the browser sends about money is ignored.

**How a riser is priced** (per riser, like riserman.com): base-range price + height-range add-on + riser-type add-on + extras. Exact dimensions must sit inside the chosen ranges, tall heights are blocked on narrow bases (`max_height_by_base`), and every color costs the same. Shipping is `base_cents + per_riser_cents × risers`. Buyers can add several sizes to one order.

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

### Edit prices, sizes, colors and extras
Everything is in `site/risers.json`:

- `base_ranges` / `height_ranges`: one-inch ranges with `price_cents`. Add or remove a range and the tiles follow. The pricing table shipped here is a **placeholder**; set your real numbers before launch.
- `max_height_by_base`: the tallest height range allowed per base range (`"b0": "h2"` means a 0–1" base can go up to the 2–3" height). Taller tiles show as unavailable.
- `types` (Standard / Heavy duty) and `extras` (extra stability, wood grain) carry their own add-on prices.
- `color_groups`: name + hex per color; the swatch is drawn from the hex. All colors are free.
- `shipping`, `clearance_in`, `default_load_lbs`, `heavy_duty_suggested_above_lbs`, `max_qty_per_line`, `max_lines`, `notes_max_chars`.

Deploy to publish. The Worker and the page read the same file, so the on-page total always matches what Stripe charges.

### Discounts
Three ways, all free:

1. **Promo codes buyers type in.** Stripe Dashboard → *Products → Coupons* → create a coupon, then *Promotion codes* → create a code (e.g. `WELCOME10`). The code box is already on the Stripe payment page. No deploy needed.
2. **Automatic sales** (e.g. "20% off all risers", like a holiday sale). Create a percent-off coupon in Stripe, then in `site/discounts.json` set the rule's `stripe_coupon` to its id, `percent_off` to the same number, `active: true`, and optionally `starts` / `ends` dates, `min_qty`, and `code_display` (the code name shown in the summary). With `banner: true` the sale also shows as the orange bar across the top of the site. The order summary shows the discount line and the Worker applies the coupon at checkout. Deploy to publish.
3. **Price changes.** Edit `price_cents` in `site/risers.json`.

Stripe does not allow an automatic coupon and a typed promo code on the same checkout, so when an automatic rule matches, the promo-code box is not shown.

### Orders
Each paid checkout is stored in the `ORDERS` KV namespace as `order:<session id>` with every size's exact dimensions, load, color, extras and notes, plus the shipping address and totals, and emailed to `ORDER_EMAIL_TO` in a print-ready format. Stripe's dashboard remains the place for refunds and receipts. Ship with [Pirate Ship](https://www.pirateship.com) for commercial USPS rates.

### Sales tax
`STRIPE_AUTOMATIC_TAX = "true"` turns on Stripe Tax (0.5% per transaction). For a flat Texas rate instead, create a Tax Rate in Stripe and put its id in `STRIPE_TAX_RATE_ID`. Leave both empty for no tax.

## Still open (from the handoff doc)
- Domain name
- Flat Texas tax vs Stripe Tax
- Real pricing table, shipping rates and lead time in `site/risers.json` (placeholders now)
- Real product photos: the hero is an SVG illustration in `site/img/`; add a color swatch photo grid under step 4 once you have one
- Contact email in `site/risers.json`
- Real reviews in the Reviews section (placeholder card now)
- Etsy listing and stock sync (needs an Etsy Seller App; see the handoff doc)
