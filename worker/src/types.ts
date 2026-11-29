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
}

export interface Range { id: string; label: string; min_in: number; max_in: number; price_cents: number }
export interface RiserType { id: string; name: string; blurb?: string; price_delta_cents: number }
export interface Color { id: string; name: string; hex: string }
export interface Extra { id: string; name: string; blurb?: string; price_cents: number }

export interface RiserConfig {
  updated: string;
  store: { name: string; tagline?: string; etsy_shop_url?: string; contact_email?: string; contact_phone?: string; ships_from?: string; lead_time?: string };
  currency: string;
  clearance_in: number;
  min_short_side_in: number;
  max_load_lbs: number;
  default_load_lbs: number;
  heavy_duty_suggested_above_lbs: number;
  max_qty_per_line: number;
  max_lines: number;
  types: RiserType[];
  base_ranges: Range[];
  height_ranges: Range[];
  max_height_by_base: Record<string, string>;
  color_groups: { name: string; colors: Color[] }[];
  extras: Extra[];
  shipping: { allowed_countries: string[]; label: string; base_cents: number; per_riser_cents: number; min_days: number; max_days: number };
  notes_max_chars: number;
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

/** One configured riser size as the browser sends it. */
export interface LineRequest {
  type: string;
  base: string;
  height: string;
  width_in: number;
  depth_in: number;
  height_in: number;
  load_lbs: number;
  color: string;
  extras?: string[];
  notes?: string;
  qty: number;
}

export interface ResolvedLine {
  type: RiserType;
  base: Range;
  height: Range;
  width_in: number;
  depth_in: number;
  height_in: number;
  load_lbs: number;
  color: Color;
  extras: Extra[];
  notes: string;
  qty: number;
  unit_cents: number;
  line_cents: number;
  title: string;
  description: string;
}

export interface ResolvedOrder {
  lines: ResolvedLine[];
  riser_count: number;
  subtotal_cents: number;
  shipping_cents: number;
}
