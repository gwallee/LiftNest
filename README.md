# LiftNest — custom furniture risers, web store

LiftNest is the standalone web store for the Etsy shop [WorldOfGreatWonders](https://www.etsy.com/shop/WorldOfGreatWonders). It takes its own payments, costs $0/month to run, and keeps Etsy as a second channel.

- `site/` — storefront (plain HTML/CSS/JS, no build step). `index.html`: header with Black risers, Sign in and a cart icon, an intro to the risers with the listing photos and a Configure button, then the configurator (pocket size with a fit finder, lift height, quantity), an order table and a sticky checkout bar. `admin.html`: order list for admin accounts. Everything it offers comes from `site/risers.json`: the pocket sizes, lift heights and the price for every combination, finishes, shipping, limits and the spec table.
- `functions/api/[[path]].ts` — a Cloudflare Pages Function that handles every `/api/*` route using the code in `src/`: Stripe Checkout sessions, the Stripe webhook that records orders, sign-in, the admin API and the public config endpoint.

**What it connects to**

| Service | Used for | Cost |
| --- | --- | --- |
| [Cloudflare Pages](https://pages.cloudflare.com) + Pages Functions + KV | Hosting the site, the API, and the order log | Free tier (100k Function requests/day) |
| [Stripe Checkout](https://stripe.com/payments/checkout) | Payment page, cards, Apple Pay, Google Pay, promo codes, coupons, receipts | 2.9% + 30¢ per sale, no monthly fee |
| [Resend](https://resend.com) (optional) | Email you when an order comes in | Free tier (3,000/month) |
| Etsy | "Shop on Etsy instead" link on each product. Listing/stock sync is a later step (see the handoff doc). | — |

Prices are read only from `site/risers.json` on the server. Anything the browser sends about money is ignored.

**How a set is priced**: `price_matrix_cents[pocket][lift]`, mirroring the Etsy listing's two option menus (pocket size 1.00" to 4.00" in quarter-inch steps × lift 1" to 4"). All finishes cost the same. Shipping is `base_cents + per_unit_cents × sets`. Buyers can add several sizes to one order.

## Run it locally

```bash
npm install
cp .dev.vars.example .dev.vars   # put a Stripe *test* key in it
npm run dev                      # http://localhost:8788
```

`npm test` runs the pricing, discount, and webhook-signature tests. `npm run check` typechecks.

## Deploy (first time, about 30 minutes)

1. **Stripe.** Create an account at stripe.com, add the business details and bank account. In *Settings → Payment methods* turn on Apple Pay and Google Pay. Copy the secret key from *Developers → API keys*.
2. **Cloudflare.** `npx wrangler login`, then create the order store and paste its id into `wrangler.toml`:
   ```bash
   npx wrangler kv namespace create ORDERS
   ```
   Create the Pages project once with `npx wrangler pages project create liftnest` (or connect the GitHub repo in the Cloudflare dashboard under *Workers & Pages → Create → Pages*, build command empty, build output directory `site`; every push to `main` then deploys).
3. **Secrets.**
   ```bash
   npx wrangler pages secret put STRIPE_SECRET_KEY
   npx wrangler pages secret put STRIPE_WEBHOOK_SECRET   # after step 5; put a placeholder for now
   npx wrangler pages secret put RESEND_API_KEY          # optional
   ```
   Set `ORDER_EMAIL_TO` / `ORDER_EMAIL_FROM` in `wrangler.toml` if you want order emails. (With Git-connected deploys, secrets and the KV binding can also be set in the Pages project's *Settings → Variables and Secrets* / *Bindings*.)
4. **Deploy.** `npm run deploy` prints the `liftnest.pages.dev` URL. The site and API are live there.
5. **Webhook.** In Stripe *Developers → Webhooks* add an endpoint `https://<your-url>/api/stripe-webhook` for the event `checkout.session.completed`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET` and deploy again.
6. **Test.** Place a $1 order with a real card, confirm the order appears in KV (*Workers & Pages → KV → ORDERS*) and the email arrives, then refund it in Stripe.
7. **Accounts and admins.** Add one secret (Pages project → *Settings → Variables and Secrets*, or `npx wrangler pages secret put SESSION_SECRET`): `SESSION_SECRET`, a long random string that signs login cookies. Anyone can then create an account from the top bar (email + password, hashed with PBKDF2 and stored in KV); it saves their cart to the account so it follows them across devices, and shows their past orders. Checkout works without an account too. The addresses listed in `ADMIN_EMAILS` in `wrangler.toml` get the Admin link and the Orders page once they have created an account. **Create the admin accounts right after the first deploy**: there is no email verification, so until an admin address has an account anyone who knows it could register it first. If that ever happens, delete the `user:<email>` key in KV and register again.
8. **Domain (optional).** Buy one at Cloudflare Registrar, then in the Pages project's *Custom domains* tab add it. Nothing in the code changes; URLs are derived from the request origin.

## Day-to-day

### Edit prices, sizes and finishes
Everything is in `site/risers.json`:

- `pocket_sizes_in` and `lift_heights_in` are the two menus. `price_matrix_cents` has one row per pocket size and one column per lift height. The 1" and 4" columns, and the 1.00" and 4.00" rows, were copied from the Etsy listing on 2026-11-29; the remaining 2" and 3" cells were interpolated and **should be checked against the listing's variation table**.
- `product.sold_as` is what one unit means (`set of 4`). Change `count` and `label` if a unit is a single riser or a pair.
- `finishes`: the first entry marked `default` is what orders use. The page does not offer a finish choice right now; the list is kept so one can be added back later.
- `fit.clearance_in`: what the fit finder adds to a measured leg before rounding up to the next pocket size.
- `shipping`, `product.max_qty_per_line`, `product.max_lines`, `product.notes_max_chars`, `specs`.
- `product.photos`: the listing photos. Save them into `site/img/photos/` as `risers-1.jpg` … `risers-4.jpg` (see the README in that folder). Missing files are skipped.

Deploy to publish. The Function and the page read the same file, so the on-page total always matches what Stripe charges.

### Discounts
Three ways, all free:

1. **Promo codes buyers type in.** Stripe Dashboard → *Products → Coupons* → create a coupon, then *Promotion codes* → create a code (e.g. `WELCOME10`). The code box is already on the Stripe payment page. No deploy needed.
2. **Automatic sales** (e.g. "20% off every set" for a holiday). Create a percent-off coupon in Stripe, then in `site/discounts.json` set the rule's `stripe_coupon` to its id, `percent_off` to the same number, `active: true`, and optionally `starts` / `ends` dates, `min_qty`, and `code_display` (the code name shown in the summary). With `banner: true` the sale also shows as the orange bar across the top of the site. The order summary shows the discount line and the Function applies the coupon at checkout. Deploy to publish.
3. **Price changes.** Edit `price_cents` in `site/risers.json`.

Stripe does not allow an automatic coupon and a typed promo code on the same checkout, so when an automatic rule matches, the promo-code box is not shown.

### Customer accounts
Stored in the same KV namespace under `user:<email>` with a salted PBKDF2 password hash and the saved cart. The cart on a device merges with the account's cart at sign-in and is kept current as it changes; it is cleared after a successful checkout. The Account page lists orders placed with that email. An account whose email is in `ADMIN_EMAILS` is an admin.

### Orders
Sign in with an admin account, then open *Admin* in the top bar for the order list: date, customer, shipping address, each size ordered, total, and a Fulfilled checkbox. Each paid checkout is stored in the `ORDERS` KV namespace as `order:<session id>` with every line's pocket size, lift, finish, quantity and notes, plus the shipping address and totals, and emailed to `ORDER_EMAIL_TO` in a print-ready format. Stripe's dashboard remains the place for refunds and receipts. Ship with [Pirate Ship](https://www.pirateship.com) for commercial USPS rates.

### Sales tax
`STRIPE_AUTOMATIC_TAX = "true"` turns on Stripe Tax (0.5% per transaction). For a flat Texas rate instead, create a Tax Rate in Stripe and put its id in `STRIPE_TAX_RATE_ID`. Leave both empty for no tax.

## Model variants (STL)
Admins have a **Models** page in the top bar: pick a pocket size and lift and download the STL; the Orders page links each line to it. The reference `models/reference/riser.3mf` is built into the site (`npm run models:embed` refreshes `src/reference-model.ts` after you replace the file), and an upload on the page overrides it. Both are served only to admins. The same algorithm runs locally in `tools/riser_variants.py`, which turns the one riser you print today into a model for every pocket size and lift height in the configurator. The reference is `models/reference/riser.3mf` (the Bambu Studio export: 2.25" × 2.25" pocket, 4" lift, 0.30" deep pocket; STL works too, and `--ref-pocket` / `--ref-lift` override the dimensions). Run:

```bash
npm run models                 # all 52 sizes → models/generated/ (STL, about 1.3 MB each)
python3 tools/riser_variants.py models/reference/riser.3mf --pocket 3.00 --lift 2
```

It does not scale the mesh. The walls, lip and base flare slide outward and keep their exact profile; the pocket block (floor plate, pocket, lip) moves up or down with the lift; only the floor and the underside ribs stretch. The floor plate thickness is measured from the model (1.5 mm on this one; `--floor-thickness` overrides) and the foot flare below 0.5" is kept as is (`--z-split`). Units come from the file. Open a generated file in your slicer and check one size before printing a batch.

## Still open (from the handoff doc)
- Domain name
- Flat Texas tax vs Stripe Tax
- Confirm the interpolated 2" and 3" prices in `site/risers.json`
- Confirm whether a unit is a set of 4 (`product.sold_as`)
- Save the four listing photos into `site/img/photos/`
- Contact email, shipping rate and lead time in `site/risers.json`
- Etsy listing and stock sync (needs an Etsy Seller App; see the handoff doc)
