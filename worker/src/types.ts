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

export interface OptionValue {
  label: string;
  price_delta_cents?: number;
}

export interface ProductOption {
  key: string;
  name: string;
  help?: string;
  values: OptionValue[];
}

export interface Product {
  sku: string;
  etsy_listing_id?: number;
  title: string;
  subtitle?: string;
  slug: string;
  price_cents: number;
  compare_at_cents?: number | null;
  currency: string;
  made_to_order: boolean;
  quantity: number | null;
  max_qty?: number;
  unit_label?: string;
  options: ProductOption[];
  notes_prompt?: string;
  images: string[];
  description_md: string;
  shipping_profile: string;
  etsy_url?: string;
  featured?: boolean;
  active: boolean;
}

export interface ShippingRate {
  id: string;
  label: string;
  amount_cents: number;
  min_days: number;
  max_days: number;
}

export interface ShippingProfile {
  allowed_countries: string[];
  rates: ShippingRate[];
}

export interface Catalog {
  updated: string;
  store: {
    name: string;
    tagline?: string;
    etsy_shop_url?: string;
    contact_email?: string;
    ships_from?: string;
  };
  shipping_profiles: Record<string, ShippingProfile>;
  products: Product[];
}

export interface DiscountRule {
  id: string;
  label: string;
  stripe_coupon: string;
  skus?: string[];
  min_qty?: number;
  min_subtotal_cents?: number;
  starts?: string | null;
  ends?: string | null;
  active: boolean;
}

export interface Discounts {
  rules: DiscountRule[];
}

export interface CheckoutRequest {
  sku: string;
  qty: number;
  options: Record<string, string>;
  notes?: string;
}

export interface ResolvedLine {
  product: Product;
  qty: number;
  unit_cents: number;
  subtotal_cents: number;
  chosen: { key: string; name: string; label: string }[];
  summary: string;
  notes: string;
}
