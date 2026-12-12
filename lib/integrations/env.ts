/**
 * The website's dashboard API (shingaraproduction.com). Set WEBSITE_URL,
 * WEBSITE_API_KEY and WEBSITE_API_SECRET. The old WOOCOMMERCE_URL,
 * WOOCOMMERCE_CONSUMER_KEY and WOOCOMMERCE_CONSUMER_SECRET names are still read
 * as a fallback, so nothing breaks before they're renamed in Vercel.
 */
const firstEnv = (...keys: string[]) => keys.map((k) => process.env[k]).find(Boolean) || "";
const websiteKey = () => firstEnv("WEBSITE_API_KEY", "WOOCOMMERCE_CONSUMER_KEY");
const websiteSecret = () => firstEnv("WEBSITE_API_SECRET", "WOOCOMMERCE_CONSUMER_SECRET");

/** The website's address, without a trailing slash; "" when not configured. */
export const websiteUrl = () => firstEnv("WEBSITE_URL", "WOOCOMMERCE_URL").replace(/\/$/, "");

/** Credentials for the dashboard API's Basic auth header (base64 of key:secret). */
export const websiteBasicAuth = () => Buffer.from(`${websiteKey()}:${websiteSecret()}`).toString("base64");

export const websiteConfigured = () => Boolean(websiteUrl() && websiteKey() && websiteSecret());

export const requiredPathaoEnv = ["PATHAO_CLIENT_ID", "PATHAO_CLIENT_SECRET", "PATHAO_USERNAME", "PATHAO_PASSWORD"] as const;

export const requiredPathaoBookingEnv = [
  "PATHAO_STORE_ID",
  "PATHAO_CITY_ID",
  "PATHAO_ZONE_ID",
  "PATHAO_AREA_ID",
] as const;

export function hasEnv(keys: readonly string[]) {
  return keys.every((key) => Boolean(process.env[key]));
}
