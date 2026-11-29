export interface Env {
  ASSETS: Fetcher;
  ORDERS: KVNamespace;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  RESEND_API_KEY?: string;
  ORDER_EMAIL_TO?: string;
  ORDER_EMAIL_FROM?: string;
  SITE_URL?: string;
  STRIPE_API_BASE?: string;
  STRIPE_TAX_RATE_ID?: string;
  STRIPE_AUTOMATIC_TAX?: string;
  SESSION_SECRET: string;
  ADMIN_EMAILS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  AUTH_DEV_EMAIL?: string;
}

/** The only part of the execution context the handler uses; Workers and Pages Functions both provide it. */
export interface Ctx { waitUntil(promise: Promise<unknown>): void }

export interface Finish { id: string; name: string; hex: string; default?: boolean }

export interface RiserConfig {
  updated: string;
  store: { name: string; tagline?: string; etsy_shop_url?: string; etsy_listing_url?: string; contact_email?: string; ships_from?: string; lead_time_days?: string };
  currency: string;
  product: { name: string; short?: string; sold_as: { count: number; label: string }; max_qty_per_line: number; max_lines: number; notes_max_chars: number; photos: string[] };
  fit: { clearance_in: number; min_leg_in: number };
  pocket_sizes_in: string[];
  lift_heights_in: number[];
  price_matrix_cents: Record<string, number[]>;
  finishes: Finish[];
  shipping: { allowed_countries: string[]; label: string; base_cents: number; per_unit_cents: number; min_days: number; max_days: number };
  specs: [string, string][];
}

export interface DiscountRule {
  id: string;
  label: string;
  detail?: string;
  code_display?: string;
  stripe_coupon: string;
  percent_off?: number;
  amount_off_cents?: number;
  min_qty?: number;
  min_subtotal_cents?: number;
  starts?: string | null;
  ends?: string | null;
  banner?: boolean;
  active: boolean;
}
export interface Discounts { rules: DiscountRule[] }

/** One configured size as the browser sends it. */
export interface LineRequest { pocket: string; lift: number; finish: string; notes?: string; qty: number }

export interface ResolvedLine {
  pocket: string;
  lift: number;
  finish: Finish;
  notes: string;
  qty: number;
  unit_cents: number;
  line_cents: number;
  title: string;
  description: string;
}

export interface ResolvedOrder { lines: ResolvedLine[]; unit_count: number; subtotal_cents: number; shipping_cents: number }
