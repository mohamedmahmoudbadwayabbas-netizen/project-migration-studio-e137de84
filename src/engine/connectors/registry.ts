import { SallaAdapter } from './salla-adapter.js';
import { ShopifyAdapter } from './shopify-adapter.js';
import type { PlatformId, StorePlatformAdapter } from './types.js';
import { WooCommerceAdapter, ZidAdapter } from './zid-woocommerce-adapters.js';

const ADAPTERS: Record<PlatformId, StorePlatformAdapter> = {
  shopify: new ShopifyAdapter(),
  salla: new SallaAdapter(),
  zid: new ZidAdapter(),
  woocommerce: new WooCommerceAdapter(),
};

export function isSupportedPlatform(raw: string): raw is PlatformId {
  return raw === 'shopify' || raw === 'salla' || raw === 'zid' || raw === 'woocommerce';
}

export function getPlatformAdapter(platform: PlatformId): StorePlatformAdapter {
  return ADAPTERS[platform];
}
