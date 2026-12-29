import type { CommerceOrder, InboxOrderInput, OrderStatus } from "@/lib/types/commerce";
import { websiteUrl, websiteBasicAuth, websiteConfigured } from "./env";
import type { WebsitePricingOrder } from "@/lib/orders/priceEdit";

type WebsiteMeta = {
  key: string;
  value: string;
};

type WebsiteOrder = {
  id: number;
  number?: string;
  status: string;
  total?: string;
  date_created?: string;
  payment_method?: string;
  payment_method_title?: string;
  customer_note?: string;
  admin_url?: string;
  billing?: {
    first_name?: string;
    last_name?: string;
    phone?: string;
    address_1?: string;
    city?: string;
  };
  shipping?: {
    first_name?: string;
    last_name?: string;
    address_1?: string;
    city?: string;
  };
  line_items?: Array<{
    name: string;
    quantity?: number;
    total?: string;
    image?: { src?: string } | null;
    meta_data?: Array<{ key?: string; display_key?: string; value?: unknown; display_value?: unknown }>;
  }>;
  fee_lines?: Array<{ name: string }>;
  meta_data?: WebsiteMeta[];
};

function getWebsiteBaseURL() {
  const url = websiteUrl();
  if (!url) throw new Error("WEBSITE_URL is not configured");
  return url;
}

async function websiteFetch<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  if (!websiteConfigured()) {
    throw new Error("Website API credentials are not configured");
  }

  const auth = websiteBasicAuth();

  const response = await fetch(`${getWebsiteBaseURL()}/api/dashboard/v1${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    cache: "no-store",
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;

  if (!response.ok) {
    throw new Error(data?.message || `Website request failed with ${response.status}`);
  }

  return data as T;
}

export type WebsiteOrderLite = Pick<WebsiteOrder, "id" | "status" | "total" | "date_created" | "meta_data">;

/**
 * Fetch every website order created in [after, before) with only the fields
 * finance needs. Used to reconstruct history Pathao no longer returns.
 * Dates are YYYY-MM-DD (store local time).
 */
export async function getWebsiteOrdersInRange(after: string, before: string): Promise<WebsiteOrderLite[]> {
  const all: WebsiteOrderLite[] = [];
  for (let page = 1; page <= 50; page++) {
    const params = new URLSearchParams({
      per_page: "100",
      page: String(page),
      status: "any",
      after: `${after}T00:00:00`,
      before: `${before}T00:00:00`,
      _fields: "id,status,total,date_created,meta_data",
    });
    const rows = await websiteFetch<WebsiteOrderLite[]>(`/orders?${params}`);
    all.push(...rows);
    if (rows.length < 100) break;
  }
  return all;
}

export type WebsiteOrderByPhone = { id: number; number?: string; status: string; total: string; date: string; phone: string };

/** Orders created in [after, before) with their billing phone (last 11 digits), for duplicate checks. */
export async function getWebsiteOrdersWithPhones(after: string, before: string): Promise<WebsiteOrderByPhone[]> {
  type Row = { id: number; number?: string; status: string; total: string; date_created: string; billing?: { phone?: string } };
  const all: WebsiteOrderByPhone[] = [];
  for (let page = 1; page <= 10; page++) {
    const params = new URLSearchParams({
      per_page: "100", page: String(page), status: "any",
      after: `${after}T00:00:00`, before: `${before}T00:00:00`,
      _fields: "id,number,status,total,date_created,billing",
    });
    const rows = await websiteFetch<Row[]>(`/orders?${params}`);
    for (const r of rows) {
      all.push({ id: r.id, number: r.number, status: r.status, total: r.total, date: r.date_created, phone: (r.billing?.phone ?? "").replace(/\D/g, "").slice(-11) });
    }
    if (rows.length < 100) break;
  }
  return all;
}

function splitName(name: string) {
  const parts = name.trim().split(/\s+/);
  return {
    firstName: parts.shift() || "Customer",
    lastName: parts.join(" "),
  };
}

function normalizeStatus(websiteStatus: string, threadopsStatus?: string): OrderStatus {
  // _threadops_status meta takes priority (used for "packed" which has no website equivalent)
  if (threadopsStatus === "packed") return "packed";
  if (threadopsStatus === "hold") return "hold";
  if (threadopsStatus === "returned") return "returned";
  if (threadopsStatus === "cancelled") return "cancelled";
  if (websiteStatus === "packed") return "packed";
  if (websiteStatus === "dispatched") return "dispatched";
  if (websiteStatus === "on-hold") return "hold";
  if (websiteStatus === "cancelled") return "cancelled";
  if (websiteStatus === "refunded" || websiteStatus === "failed") return "returned";
  if (websiteStatus === "completed") return "completed";
  if (websiteStatus === "processing" || websiteStatus === "pending") return "paid";
  return "paid";
}

export function normalizeWebsiteOrder(order: WebsiteOrder): CommerceOrder {
  const shipping = order.shipping || {};
  const billing = order.billing || {};
  const lineItems = order.line_items || [];
  const feeLines = order.fee_lines || [];
  const meta = Object.fromEntries((order.meta_data || []).map((item) => [item.key, item.value]));

  return {
    id: `#${order.number || order.id}`,
    websiteId: order.id,
    adminUrl: order.admin_url,
    source: meta._threadops_source || "Website",
    customer:
      `${billing.first_name || shipping.first_name || ""} ${billing.last_name || shipping.last_name || ""}`.trim() ||
      "Customer",
    phone: billing.phone || meta.customer_phone || "",
    // Billing first: checkout fills it and it's what gets edited in the website admin; shipping is often a stale copy
    address: billing.address_1 || shipping.address_1 || meta.customer_address || "",
    items:
      lineItems.map((item) => item.name).join(", ") ||
      feeLines.map((item) => item.name).join(", ") ||
      meta.product_text ||
      "Order item",
    payment: order.payment_method_title || order.payment_method || "Unknown",
    status: normalizeStatus(order.status, meta._threadops_status),
    websiteStatus: order.status,
    courier: "Pathao",
    pathaoStatus: meta.ptc_status || meta.pathao_status || "Not Booked",
    pathaoConsignment: meta.ptc_consignment_id || meta.pathao_consignment_id || "",
    payable: Number(meta.pathao_payable || order.total || 0),
    total: Number(order.total || 0),
    deliveryFee: Number(meta.pathao_delivery_fee || 0) || undefined,
    city: billing.city || shipping.city || "",
    margin: "Pending",
    notes: order.customer_note || "Synced from the website.",
    dateCreated: order.date_created || "",
    lineItems: lineItems.map((item) => {
      const sizeMeta = item.meta_data?.find((m) => /^(pa_)?size$/i.test(String(m.key ?? m.display_key ?? '')));
      const metaVal = sizeMeta ? String(sizeMeta.display_value ?? sizeMeta.value ?? '').trim() : '';
      const suffixMatch = item.name.match(/\s+-\s+([A-Za-z0-9]{1,5})$/);
      const size = metaVal || suffixMatch?.[1] || undefined;
      const cleanName = suffixMatch && size && suffixMatch[1].toUpperCase() === size.toUpperCase()
        ? item.name.slice(0, suffixMatch.index).trim()
        : item.name;
      return {
        name: cleanName,
        quantity: Number(item.quantity) || 0,
        total: Number(item.total) || 0,
        size: size ? size.toUpperCase() : undefined,
        image: item.image?.src || null,
      };
    }),
  };
}

/** Order count per website status slug across the whole store (one request). */
export async function getWebsiteStatusTotals(): Promise<Record<string, number>> {
  const rows = await websiteFetch<Array<{ slug: string; total: number }>>("/reports/orders/totals");
  return Object.fromEntries(rows.map((r) => [r.slug, Number(r.total) || 0]));
}

/**
 * Fetch a single page of website orders with total count metadata.
 * Used for the paginated Orders view.
 */
export async function getWebsiteOrdersPage(
  page: number,
  perPage: number,
  status?: string,
  search?: string,
): Promise<{ orders: CommerceOrder[]; total: number; totalPages: number }> {
  if (!websiteConfigured()) {
    return { orders: getMockOrders(), total: 3, totalPages: 1 };
  }

  const auth = websiteBasicAuth();

  const params = new URLSearchParams({
    per_page: String(perPage),
    page: String(page),
    orderby: "date",
    order: "desc",
  });
  if (status) params.set("status", status);
  if (search) params.set("search", search);

  const response = await fetch(`${getWebsiteBaseURL()}/api/dashboard/v1/orders?${params}`, {
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    cache: "no-store",
  });

  const total = Number(response.headers.get("X-WP-Total") || 0);
  const totalPages = Number(response.headers.get("X-WP-TotalPages") || 1);
  const text = await response.text();
  const data = text ? JSON.parse(text) : [];

  if (!response.ok) {
    throw new Error(data?.message || `Website request failed with ${response.status}`);
  }

  const orders = Array.isArray(data) ? data.map(normalizeWebsiteOrder) : getMockOrders();
  return { orders, total, totalPages };
}

/**
 * Fetch website orders.
 * By default returns only the first page (100 newest) for fast UI rendering.
 * Pass paginate:true only when you need the full dataset (e.g. reporting/metrics).
 */
export async function getWebsiteOrders(
  searchParams: URLSearchParams,
  opts: { paginate?: boolean; perPage?: number } = {},
) {
  if (!websiteConfigured()) return getMockOrders();

  const perPage = opts.perPage ?? 100;

  try {
    const status = searchParams.get("status");
    const after  = searchParams.get("after");
    const before = searchParams.get("before");

    const baseQuery = new URLSearchParams({
      per_page: String(perPage),
      orderby: "date",
      order: "desc",
    });
    if (status) baseQuery.set("status", status);
    if (after)  baseQuery.set("after",  after);
    if (before) baseQuery.set("before", before);

    if (!opts.paginate) {
      // Fast path: single request, newest orders only
      baseQuery.set("page", "1");
      const orders = await websiteFetch<WebsiteOrder[]>(`/orders?${baseQuery}`);
      return Array.isArray(orders) ? orders.map(normalizeWebsiteOrder) : getMockOrders();
    }

    // Full pagination (used by metrics/reporting)
    const allOrders: WebsiteOrder[] = [];
    let page = 1;
    while (true) {
      baseQuery.set("page", String(page));
      const batch = await websiteFetch<WebsiteOrder[]>(`/orders?${baseQuery}`);
      if (!Array.isArray(batch) || batch.length === 0) break;
      allOrders.push(...batch);
      if (batch.length < perPage) break;
      page++;
    }
    return allOrders.map(normalizeWebsiteOrder);
  } catch (error) {
    console.warn("Failed to fetch from the website, returning mock data:", error);
    return getMockOrders();
  }
}

/**
 * Fetch every order matching `query` (status may be a comma list). Reads the
 * page count from the first response, then loads the remaining pages in
 * parallel. Throws on failure rather than falling back to mock data, so
 * callers can tell the user.
 */
export async function getAllWebsiteOrders(query: URLSearchParams): Promise<CommerceOrder[]> {
  if (!websiteConfigured()) throw new Error("Website API credentials are not configured");

  const auth = websiteBasicAuth();

  const fetchPage = async (page: number) => {
    const params = new URLSearchParams(query);
    params.set("per_page", "100");
    params.set("page", String(page));
    const response = await fetch(`${getWebsiteBaseURL()}/api/dashboard/v1/orders?${params}`, {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
      cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.message || `Website request failed with ${response.status}`);
    return { rows: data as WebsiteOrder[], totalPages: Number(response.headers.get("X-WP-TotalPages") || 1) };
  };

  const first = await fetchPage(1);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, first.totalPages - 1) }, (_, i) => fetchPage(i + 2)),
  );
  return [first, ...rest].flatMap((p) => p.rows).map(normalizeWebsiteOrder);
}

function getMockOrders(): CommerceOrder[] {
  return [
    {
      id: "#1001",
      websiteId: 1001,
      source: "Website",
      customer: "Ayesha Khan",
      phone: "01700000001",
      address: "Gulshan, Dhaka",
      items: "Black Linen Shirt",
      payment: "Cash on Delivery",
      status: "paid",
      courier: "Pathao",
      pathaoStatus: "Delivered",
      pathaoConsignment: "PC-001",
      payable: 2450,
      total: 2450,
      city: "Dhaka",
      margin: "Pending",
      notes: "Mock order for testing",
    },
    {
      id: "#1002",
      websiteId: 1002,
      source: "Website",
      customer: "Farah Ahmed",
      phone: "01700000002",
      address: "Banani, Dhaka",
      items: "White Cotton Robe",
      payment: "Cash on Delivery",
      status: "packed",
      courier: "Pathao",
      pathaoStatus: "Ready",
      pathaoConsignment: "",
      payable: 3200,
      total: 3200,
      city: "Dhaka",
      margin: "Pending",
      notes: "Mock order for testing",
    },
    {
      id: "#1003",
      websiteId: 1003,
      source: "Website",
      customer: "Noor Hassan",
      phone: "01700000003",
      address: "Dhanmondi, Dhaka",
      items: "Navy Chambray Shirt",
      payment: "Cash on Delivery",
      status: "hold",
      courier: "Pathao",
      pathaoStatus: "Ready",
      pathaoConsignment: "",
      payable: 2800,
      total: 2800,
      city: "Dhaka",
      margin: "Pending",
      notes: "Mock order for testing",
    },
  ];
}

export type InboxOrderExtras = {
  email?: string;
  /** Record delivery like a checkout order: a shipping line "Inside Dhaka" (80) / "Outside Dhaka" (130). */
  shippingLine?: { title: string; total: number; methodId?: string; instanceId?: string };
  meta?: { key: string; value: string }[];
};

export async function createInboxWebsiteOrder(payload: InboxOrderInput, extras: InboxOrderExtras = {}) {
  const name    = String(payload.name    || "").trim();
  const phone   = String(payload.phone   || "").trim();
  const address = String(payload.address || "").trim();
  const price   = Number(payload.price   || 0);

  // Support multi-item orders passed as `items` array; fall back to legacy single-product fields
  const lines: Array<{ product: string; productId?: number; variationId?: number; qty: number; price: number }> =
    payload.items?.length
      ? payload.items.map((i) => ({ product: i.product, productId: i.productId, variationId: i.variationId, qty: i.qty, price: i.price }))
      : [{ product: String(payload.product || "").trim(), productId: payload.productId, variationId: payload.variationId, qty: Number(payload.quantity || 1), price }];

  const totalPrice     = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const productText    = lines.map((l) => l.product).join(", ");
  const deliveryCharge = Number(payload.deliveryCharge || 0);
  const codPayable     = totalPrice + deliveryCharge;

  if (!name || !phone || !address || !productText || !totalPrice) {
    throw new Error("Name, phone, address, product, and price are required");
  }

  const { firstName, lastName } = splitName(name);
  const city = String(payload.city || address.split(",").at(-1) || "").trim();

  // Use line_items for products with website IDs; fall back to fee_lines for free-text items
  const hasWebsiteIds = lines.every((l) => l.productId);
  const lineItems = hasWebsiteIds
    ? lines.map((l) => ({
        product_id: Number(l.productId),
        variation_id: l.variationId ? Number(l.variationId) : undefined,
        quantity: l.qty,
        // The price typed on the order, not the catalogue price
        ...(l.price > 0 ? { subtotal: (l.price * l.qty).toFixed(2), total: (l.price * l.qty).toFixed(2) } : {}),
      }))
    : undefined;

  const feeLines = hasWebsiteIds
    ? undefined
    : lines.map((l) => ({ name: l.product, total: String(l.price * l.qty) }));

  const shippingLine = extras.shippingLine ?? (deliveryCharge > 0 ? { title: "Delivery", total: deliveryCharge } : undefined);

  const created = await websiteFetch<WebsiteOrder>("/orders", {
    method: "POST",
    body: JSON.stringify({
      payment_method: "cod",
      payment_method_title: "Cash on delivery",
      set_paid: false,
      status: "processing",
      billing:  { first_name: firstName, last_name: lastName, phone, address_1: address, city, country: "BD", ...(extras.email ? { email: extras.email } : {}) },
      shipping: { first_name: firstName, last_name: lastName, address_1: address, city, country: "BD" },
      line_items: lineItems,
      fee_lines:  feeLines,
      ...(shippingLine ? {
        shipping_lines: [{
          method_id: shippingLine.methodId ?? "flat_rate",
          ...(shippingLine.instanceId ? { instance_id: shippingLine.instanceId } : {}),
          method_title: shippingLine.title,
          total: String(shippingLine.total),
        }],
      } : {}),
      meta_data: [
        { key: "_threadops_source", value: "Inbox -> Website" },
        { key: "customer_phone",   value: phone },
        { key: "customer_address", value: address },
        { key: "product_text",     value: productText },
        { key: "pathao_status",    value: "Ready" },
        { key: "pathao_payable",   value: String(codPayable) },
        ...(extras.meta ?? []),
      ],
    }),
  });

  return normalizeWebsiteOrder(created);
}

async function websitePutOrder(websiteId: number, payload: Record<string, unknown>, label: string): Promise<boolean> {
  if (!websiteConfigured()) return false;
  try {
    await websiteFetch(`/orders/${websiteId}`, { method: "PUT", body: JSON.stringify(payload) });
    return true;
  } catch (e) {
    console.warn(`${label}(${websiteId}):`, e);
    return false;
  }
}

/**
 * Write Pathao consignment ID and status back to a website order's meta.
 * Called immediately after a successful Pathao booking so the order shows
 * the live consignment ID on next load without waiting for a webhook.
 */
export async function updateWebsiteOrderPathaoMeta(
  websiteId: number,
  consignmentId: string,
  pathaoStatus: string,
  deliveryFee?: number,
): Promise<void> {
  const meta: Array<{ key: string; value: string }> = [
    { key: "ptc_consignment_id", value: consignmentId },
    { key: "ptc_status",         value: pathaoStatus  },
    // Marks this order as genuinely booked by us — the Pathao webhook requires this
    // marker before trusting any consignment ID match, so foreign/unrelated Pathao
    // shipments (e.g. from another store on the same merchant account) can never
    // attach their status to an order we never sent.
    { key: "ptc_booked_by_us",   value: "1" },
  ];
  if (deliveryFee != null) meta.push({ key: "pathao_delivery_fee", value: String(deliveryFee) });
  // Throws on failure: a parcel the website doesn't know about could be booked a second time from its admin.
  await websiteFetch(`/orders/${websiteId}`, { method: "PUT", body: JSON.stringify({ meta_data: meta }) });
}

/** Reserve an order for booking. Throws if it already has a parcel or the website admin is booking it. */
export async function claimWebsiteOrderBooking(websiteId: number): Promise<void> {
  await websiteFetch(`/orders/${websiteId}/booking`, { method: "POST" });
}

export async function releaseWebsiteOrderBooking(websiteId: number): Promise<void> {
  await websiteFetch(`/orders/${websiteId}/booking`, { method: "DELETE" });
}

export async function updateWebsiteOrderPathaoStatus(websiteId: number, pathaoStatus: string): Promise<void> {
  await websiteFetch(`/orders/${websiteId}`, {
    method: "PUT",
    body: JSON.stringify({
      meta_data: [
        { key: "ptc_status", value: pathaoStatus },
        { key: "pathao_status", value: pathaoStatus },
      ],
    }),
  });
}

export async function clearWebsiteOrderPathaoMeta(websiteId: number): Promise<void> {
  await websiteFetch(`/orders/${websiteId}`, {
    method: "PUT",
    body: JSON.stringify({
      meta_data: [
        { key: "ptc_consignment_id", value: "" },
        { key: "pathao_consignment_id", value: "" },
        { key: "ptc_booked_by_us", value: "" },
        { key: "ptc_status", value: "Not Booked" },
        { key: "pathao_status", value: "Not Booked" },
        { key: "pathao_delivery_fee", value: "" },
      ],
    }),
  });
}

export async function trashWebsiteOrder(websiteId: number): Promise<void> {
  await websiteFetch(`/orders/${websiteId}`, { method: "DELETE" });
}

export async function updateWebsiteOrderStatus(websiteId: number, status: string): Promise<void> {
  await websitePutOrder(websiteId, { status }, `updateWebsiteOrderStatus(${status})`);
}

export type WebsiteLineItem = { product_id: number; name: string; quantity: number; total: number };

/**
 * Line items for the given website order ids, fetched 100 at a time.
 * Orders that no longer exist are simply absent from the result.
 */
export async function getWebsiteOrderLineItems(ids: number[]): Promise<Map<number, WebsiteLineItem[]>> {
  const out = new Map<number, WebsiteLineItem[]>();
  const unique = [...new Set(ids.filter(n => Number.isInteger(n) && n > 0))];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const params = new URLSearchParams({
      include: chunk.join(','),
      per_page: '100',
      status: 'any',
      _fields: 'id,number,line_items',
    });
    const rows = await websiteFetch<Array<{ id: number; number?: string; line_items?: Array<{ product_id: number; name: string; quantity: number; total: string }> }>>(`/orders?${params}`);
    for (const r of rows) {
      const items = (r.line_items || []).map(li => ({
        product_id: li.product_id, name: li.name, quantity: Number(li.quantity) || 0, total: Number(li.total) || 0,
      }));
      out.set(r.id, items);
      if (Number(r.number)) out.set(Number(r.number), items);
    }
  }
  return out;
}

export type WebsiteStockProduct = {
  id: number;
  name: string;
  sku: string;
  image: string | null;
  price: number;
  /** price before any sale (equals price when nothing is on sale) */
  regularPrice: number;
  stock: number;
  variants: { id: number; size: string; sku: string; stock: number }[];
};

/** Stock on hand for every published product (variable products summed over their variations). */
export async function getWebsiteStockLevels(): Promise<WebsiteStockProduct[]> {
  type P = { id: number; name: string; sku: string; price: string; regular_price: string; type: string; stock_quantity: number | null; variations: number[]; images?: { src: string }[] };
  type V = { id: number; sku: string; regular_price: string; stock_quantity: number | null; attributes: { name: string; option: string }[] };
  const products: P[] = [];
  for (let page = 1; page <= 10; page++) {
    const rows = await websiteFetch<P[]>(`/products?per_page=100&page=${page}&status=publish&_fields=id,name,sku,price,regular_price,type,stock_quantity,variations,images`);
    products.push(...rows);
    if (rows.length < 100) break;
  }
  return Promise.all(products.map(async (p) => {
    let variants: WebsiteStockProduct["variants"] = [];
    let regular = Number.parseFloat(p.regular_price) || 0;
    if (p.type === "variable" && p.variations.length) {
      const vs = await websiteFetch<V[]>(`/products/${p.id}/variations?per_page=100&_fields=id,sku,regular_price,stock_quantity,attributes`);
      // The parent of a variable product has no regular price of its own
      regular = Math.max(regular, ...vs.map((v) => Number.parseFloat(v.regular_price) || 0));
      variants = vs.map((v) => ({
        id: v.id,
        size: v.attributes.map((a) => a.option).join(" / ") || "—",
        sku: v.sku || "",
        stock: Math.max(0, v.stock_quantity ?? 0),
      }));
    }
    const stock = variants.length ? variants.reduce((s, v) => s + v.stock, 0) : Math.max(0, p.stock_quantity ?? 0);
    const price = Number.parseFloat(p.price) || 0;
    return { id: p.id, name: p.name, sku: p.sku || "", image: p.images?.[0]?.src || null, price, regularPrice: Math.max(regular, price), stock, variants };
  }));
}

/** Set the stock count of a product, or of one of its variations. Returns the saved quantity. */
export async function setWebsiteStock(productId: number, variationId: number | null, quantity: number): Promise<number> {
  const path = variationId ? `/products/${productId}/variations/${variationId}` : `/products/${productId}`;
  const saved = await websiteFetch<{ stock_quantity: number | null }>(path, {
    method: "PUT",
    body: JSON.stringify({ manage_stock: true, stock_quantity: quantity }),
  });
  return saved.stock_quantity ?? quantity;
}

/** Units sold per product (and variation) on orders placed since `after` (YYYY-MM-DD), cancelled/refunded excluded. */
export async function getWebsiteUnitsSold(after: string): Promise<{ productId: number; variationId: number; quantity: number; total: number; date: string }[]> {
  type O = { id: number; date_created: string; line_items: { product_id: number; variation_id: number; quantity: number; total: string }[] };
  const out: { productId: number; variationId: number; quantity: number; total: number; date: string }[] = [];
  for (let page = 1; page <= 50; page++) {
    const params = new URLSearchParams({
      after: `${after}T00:00:00`, per_page: "100", page: String(page),
      status: "processing,on-hold,completed,packed,dispatched,pending",
      _fields: "id,date_created,line_items",
    });
    const rows = await websiteFetch<O[]>(`/orders?${params}`);
    for (const o of rows) {
      for (const li of o.line_items || []) {
        out.push({ productId: li.product_id, variationId: li.variation_id || 0, quantity: Number(li.quantity) || 0, total: Number(li.total) || 0, date: o.date_created.slice(0, 10) });
      }
    }
    if (rows.length < 100) break;
  }
  return out;
}

export type ProductSales = { orders: number; units: number; revenue: number };

/**
 * Website orders per product placed since `after` (YYYY-MM-DD): orders that came
 * through the shop's checkout, cancelled / failed / refunded left out. Used to
 * work out each product page's conversion rate.
 */
export async function getWebsiteProductSales(after: string): Promise<{ byProduct: Map<number, ProductSales>; orders: number }> {
  type O = { id: number; created_via: string; line_items: { product_id: number; quantity: number; total: string }[] };
  const out = new Map<number, ProductSales & { ids: Set<number> }>();
  let orders = 0;
  for (let page = 1; page <= 50; page++) {
    const params = new URLSearchParams({
      after: `${after}T00:00:00`, per_page: "100", page: String(page),
      status: "processing,on-hold,completed,packed,dispatched,pending",
      _fields: "id,created_via,line_items",
    });
    const rows = await websiteFetch<O[]>(`/orders?${params}`);
    for (const o of rows) {
      if (o.created_via && !["checkout", "store-api"].includes(o.created_via)) continue;
      orders++;
      for (const li of o.line_items || []) {
        const s = out.get(li.product_id) || { orders: 0, units: 0, revenue: 0, ids: new Set<number>() };
        if (!s.ids.has(o.id)) { s.ids.add(o.id); s.orders++; }
        s.units += Number(li.quantity) || 0;
        s.revenue += Number(li.total) || 0;
        out.set(li.product_id, s);
      }
    }
    if (rows.length < 100) break;
  }
  return { byProduct: new Map([...out].map(([id, s]) => [id, { orders: s.orders, units: s.units, revenue: s.revenue }])), orders };
}

export type ProductViews = { since: string | null; byProduct: Map<number, { total: number; views: number }> };

/** Product page views: all-time total and the last N days. `since` is the first day the website counted them. */
export async function getWebsiteProductViews(days: number): Promise<ProductViews> {
  const r = await websiteFetch<{ since: string | null; products: { id: number; total: number; views: number }[] }>(`/reports/product-views?days=${days}`);
  return { since: r.since, byProduct: new Map(r.products.map((p) => [p.id, { total: p.total, views: p.views }])) };
}

/** Current stock count of a product or one of its variations, straight from the website. */
export async function getWebsiteStock(productId: number, variationId: number | null): Promise<number> {
  const path = variationId ? `/products/${productId}/variations/${variationId}` : `/products/${productId}`;
  const row = await websiteFetch<{ stock_quantity: number | null }>(`${path}?_fields=stock_quantity`);
  return row.stock_quantity ?? 0;
}

async function adjustWebsiteStock(
  items: Array<{ productId?: number; variationId?: number; qty: number }>,
  direction: -1 | 1,
): Promise<Array<{ productId: number; variationId: number | null; from: number; to: number }>> {
  const totals = new Map<string, { productId: number; variationId: number | null; qty: number }>();
  for (const item of items) {
    if (!item.productId || item.qty <= 0) continue;
    const vid = item.variationId ? Number(item.variationId) : null;
    const key = `${item.productId}:${vid ?? 'simple'}`;
    const prev = totals.get(key);
    totals.set(key, { productId: Number(item.productId), variationId: vid, qty: (prev?.qty ?? 0) + item.qty });
  }

  const applied: Array<{ productId: number; variationId: number | null; from: number; to: number }> = [];
  try {
    for (const entry of totals.values()) {
      const current = await getWebsiteStock(entry.productId, entry.variationId);
      const next = Math.max(0, current + direction * entry.qty);
      await setWebsiteStock(entry.productId, entry.variationId, next);
      applied.push({ productId: entry.productId, variationId: entry.variationId, from: current, to: next });
    }
    return applied;
  } catch (err) {
    await Promise.allSettled(applied.map((a) => setWebsiteStock(a.productId, a.variationId, a.from)));
    throw err;
  }
}

/**
 * Deduct `qty` from the website stock for each line item (clamped at 0).
 * Used when confirming an inbox order without creating a website order.
 * Rolls back earlier lines if a later website update fails.
 */
export function deductWebsiteStock(
  items: Array<{ productId?: number; variationId?: number; qty: number }>,
) {
  return adjustWebsiteStock(items, -1);
}

/** Add `qty` back to the website stock when cancelling or trashing a confirmed inbox order. */
export function restoreWebsiteStock(
  items: Array<{ productId?: number; variationId?: number; qty: number }>,
) {
  return adjustWebsiteStock(items, 1);
}

export type WebsiteSyncOrder = {
  id: number;
  number: string;
  status: string;
  total: number;
  dateCreated: string;
  phone: string;
  consignmentId: string;
  pathaoStatus: string;
  bookedByUs: boolean;
};

/** Orders in the given website statuses (optionally created after a date), with just what the Pathao sync needs. */
/** Order totals by order id, for the given ids (missing ids are left out). */
export async function getWebsiteOrderTotals(ids: number[]): Promise<Map<number, number>> {
  const totals = new Map<number, number>();
  const unique = [...new Set(ids.filter(n => Number.isInteger(n) && n > 0))];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const rows = await websiteFetch<{ id: number; number?: string; total: string }[]>(
      `/orders?include=${chunk.join(",")}&per_page=100&status=any&_fields=id,number,total`,
    );
    for (const r of rows) {
      totals.set(r.id, Number(r.total) || 0);
      if (Number(r.number)) totals.set(Number(r.number), Number(r.total) || 0);
    }
  }
  return totals;
}

export async function getWebsiteOrdersForSync(statuses: string[], after?: string): Promise<WebsiteSyncOrder[]> {
  type Raw = { id: number; number: string; status: string; total: string; date_created: string; billing?: { phone?: string }; meta_data?: { key: string; value: unknown }[] };
  const out: WebsiteSyncOrder[] = [];
  for (let page = 1; page <= 100; page++) {
    const params = new URLSearchParams({
      status: statuses.join(","), per_page: "100", page: String(page), orderby: "id", order: "desc",
      _fields: "id,number,status,total,date_created,billing,meta_data",
    });
    if (after) params.set("after", `${after}T00:00:00`);
    const rows = await websiteFetch<Raw[]>(`/orders?${params}`);
    for (const r of rows) {
      const meta = (k: string) => {
        const v = r.meta_data?.find((m) => m.key === k)?.value;
        return typeof v === "string" || typeof v === "number" ? String(v) : "";
      };
      out.push({
        id: r.id, number: String(r.number || r.id), status: r.status, total: Number(r.total) || 0,
        dateCreated: r.date_created, phone: r.billing?.phone || "",
        consignmentId: meta("ptc_consignment_id") || meta("pathao_consignment_id"),
        pathaoStatus: meta("ptc_status") || meta("pathao_status"),
        bookedByUs: meta("ptc_booked_by_us") === "1",
      });
    }
    if (rows.length < 100) break;
  }
  return out;
}

/** Update many orders in one go (the website's batch API, 50 per request). Returns ids that failed. */
export async function batchUpdateWebsiteOrders(updates: { id: number; status?: string; meta_data?: { key: string; value: string }[] }[]): Promise<{ updated: number; failed: { id: number; error: string }[] }> {
  let updated = 0;
  const failed: { id: number; error: string }[] = [];
  for (let i = 0; i < updates.length; i += 50) {
    const chunk = updates.slice(i, i + 50);
    try {
      const res = await websiteFetch<{ update?: { id: number; error?: { message?: string } }[] }>("/orders/batch", {
        method: "POST",
        body: JSON.stringify({ update: chunk }),
      });
      for (const r of res.update || []) {
        if (r.error) failed.push({ id: r.id, error: r.error.message || "update failed" });
        else updated++;
      }
    } catch (e) {
      for (const u of chunk) failed.push({ id: u.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { updated, failed };
}

// ─── catalog: store order, prices and stock per size ─────────────────────────

export type CatalogVariant = {
  id: number;
  size: string;
  sku: string;
  regularPrice: string;
  salePrice: string;
  stock: number;
};

export type CatalogProduct = {
  id: number;
  name: string;
  type: string;
  menuOrder: number;
  image: string | null;
  link: string;
  categories: string[];
  categoryIds: number[];
  description: string;
  /** the size chart lives here on this store */
  shortDescription: string;
  /** a sold-out product is hidden from the shop (the website hides out-of-stock products) */
  inStock: boolean;
  /** simple products carry their price and stock themselves; variable ones only on their variants */
  regularPrice: string;
  salePrice: string;
  stock: number;
  variants: CatalogVariant[];
};

/** Every published product in the order the shop shows them (menu order, then name), with each size's prices and stock. */
export async function getWebsiteCatalog(): Promise<CatalogProduct[]> {
  type P = {
    id: number; name: string; type: string; menu_order: number; permalink: string; regular_price: string; sale_price: string;
    stock_quantity: number | null; stock_status: string; images?: { src: string }[]; categories?: { id: number; name: string }[]; variations: number[];
    description: string; short_description: string;
  };
  type V = { id: number; sku: string; regular_price: string; sale_price: string; stock_quantity: number | null; attributes: { option: string }[] };
  const products: P[] = [];
  for (let page = 1; page <= 10; page++) {
    const rows = await websiteFetch<P[]>(`/products?per_page=100&page=${page}&status=publish&_fields=id,name,type,menu_order,permalink,regular_price,sale_price,stock_quantity,stock_status,images,categories,variations,description,short_description`);
    products.push(...rows);
    if (rows.length < 100) break;
  }
  const out = await Promise.all(products.map(async (p): Promise<CatalogProduct> => {
    const vs = p.type === "variable" && p.variations.length
      ? await websiteFetch<V[]>(`/products/${p.id}/variations?per_page=100&_fields=id,sku,regular_price,sale_price,stock_quantity,attributes`)
      : [];
    return {
      id: p.id,
      name: p.name,
      type: p.type,
      menuOrder: p.menu_order,
      image: p.images?.[0]?.src || null,
      link: p.permalink,
      categories: (p.categories || []).map((c) => c.name),
      categoryIds: (p.categories || []).map((c) => c.id),
      description: p.description || "",
      shortDescription: p.short_description || "",
      inStock: p.stock_status !== "outofstock",
      regularPrice: p.regular_price || "",
      salePrice: p.sale_price || "",
      stock: p.stock_quantity ?? 0,
      variants: vs.map((v) => ({
        id: v.id,
        size: v.attributes.map((a) => a.option).join(" / ") || "—",
        sku: v.sku || "",
        regularPrice: v.regular_price || "",
        salePrice: v.sale_price || "",
        stock: v.stock_quantity ?? 0,
      })),
    };
  }));
  return out.sort((a, b) => a.menuOrder - b.menuOrder || a.name.localeCompare(b.name));
}

/** Set the menu order (shop position) of many products at once. */
export async function setWebsiteMenuOrder(updates: { id: number; menuOrder: number }[]): Promise<number> {
  let saved = 0;
  for (let i = 0; i < updates.length; i += 100) {
    const res = await websiteFetch<{ update?: { id: number; error?: { message: string } }[] }>("/products/batch", {
      method: "POST",
      body: JSON.stringify({ update: updates.slice(i, i + 100).map((u) => ({ id: u.id, menu_order: u.menuOrder })) }),
    });
    const failed = (res.update || []).filter((r) => r.error);
    if (failed.length) throw new Error(`The website refused ${failed.length} product(s): ${failed[0].error!.message}`);
    saved += (res.update || []).length;
  }
  return saved;
}

export type CatalogChange = { variationId: number | null; regularPrice?: string; salePrice?: string; stock?: number };

/** Live stock of a product, or of each of its variations (by variation id). */
export async function getWebsiteStockById(productId: number): Promise<Map<number | null, number>> {
  const map = new Map<number | null, number>();
  const p = await websiteFetch<{ type: string; stock_quantity: number | null }>(`/products/${productId}?_fields=type,stock_quantity`);
  map.set(null, p.stock_quantity ?? 0);
  if (p.type === "variable") {
    const vs = await websiteFetch<{ id: number; stock_quantity: number | null }[]>(`/products/${productId}/variations?per_page=100&_fields=id,stock_quantity`);
    for (const v of vs) map.set(v.id, v.stock_quantity ?? 0);
  }
  return map;
}

/** Save price and stock changes for a product (variationId null) and/or its sizes. Only the fields given are touched. */
export async function saveWebsiteCatalogChanges(productId: number, changes: CatalogChange[]): Promise<void> {
  const body = (c: CatalogChange) => ({
    ...(c.regularPrice !== undefined ? { regular_price: c.regularPrice } : {}),
    ...(c.salePrice !== undefined ? { sale_price: c.salePrice } : {}),
    ...(c.stock !== undefined ? { manage_stock: true, stock_quantity: c.stock } : {}),
  });
  const own = changes.find((c) => c.variationId == null);
  if (own) await websiteFetch(`/products/${productId}`, { method: "PUT", body: JSON.stringify(body(own)) });
  const sizes = changes.filter((c) => c.variationId != null);
  if (sizes.length) {
    const res = await websiteFetch<{ update?: { id: number; error?: { message: string } }[] }>(`/products/${productId}/variations/batch`, {
      method: "POST",
      body: JSON.stringify({ update: sizes.map((c) => ({ id: c.variationId, ...body(c) })) }),
    });
    const failed = (res.update || []).filter((r) => r.error);
    if (failed.length) throw new Error(`The website refused ${failed.length} size(s): ${failed[0].error!.message}`);
  }
}

export type NewProductInput = {
  name: string;
  status: "publish" | "draft";
  categoryIds: number[];
  description: string;
  shortDescription: string;
  imageUrls: string[];
  menuOrder: number;
  /** empty = a simple product with one price and stock */
  sizes: { size: string; regularPrice: string; salePrice: string; stock: number; description: string }[];
  simple?: { regularPrice: string; salePrice: string; stock: number };
};

export const websiteCategories = () => websiteFetch<{ id: number; name: string; count: number }[]>("/products/categories?per_page=100&_fields=id,name,count");

/**
 * Create a product the way this store sets them up: a variable product with a
 * local "size" option, stock tracked per size, SKUs `<slug>` and `<slug>-<size>`.
 * The website copies each image URL. If the sizes can't be
 * created the product is moved to draft so a half-made product never shows.
 */
export async function createWebsiteProduct(input: NewProductInput): Promise<{ id: number; link: string; warning?: string }> {
  const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const base = {
    name: input.name,
    status: input.status,
    menu_order: input.menuOrder,
    categories: input.categoryIds.map((id) => ({ id })),
    description: input.description,
    short_description: input.shortDescription,
    images: input.imageUrls.map((src) => ({ src })),
  };
  const body = input.sizes.length
    ? { ...base, type: "variable", attributes: [{ name: "size", visible: false, variation: true, options: input.sizes.map((s) => s.size) }] }
    : {
        ...base, type: "simple", manage_stock: true, stock_quantity: input.simple?.stock ?? 0,
        regular_price: input.simple?.regularPrice ?? "", sale_price: input.simple?.salePrice ?? "",
      };

  type Created = { id: number; permalink: string; sku: string };
  let product: Created;
  try {
    product = await websiteFetch<Created>("/products", { method: "POST", body: JSON.stringify({ ...body, sku: slug }) });
  } catch (e) {
    // Another product (maybe an old draft) already uses that SKU: create without one
    if (!/sku/i.test(e instanceof Error ? e.message : "")) throw e;
    product = await websiteFetch<Created>("/products", { method: "POST", body: JSON.stringify(body) });
  }
  if (!input.sizes.length) return { id: product.id, link: product.permalink };

  const sku = product.sku || "";
  const res = await websiteFetch<{ create?: { id: number; error?: { message: string } }[] }>(`/products/${product.id}/variations/batch`, {
    method: "POST",
    body: JSON.stringify({
      create: input.sizes.map((s) => ({
        attributes: [{ name: "size", option: s.size }],
        regular_price: s.regularPrice,
        sale_price: s.salePrice,
        manage_stock: true,
        stock_quantity: s.stock,
        description: s.description,
        ...(sku ? { sku: `${sku}-${s.size.toLowerCase().replace(/[^a-z0-9]+/g, "")}` } : {}),
      })),
    }),
  }).catch((e) => ({ create: [{ id: 0, error: { message: e instanceof Error ? e.message : String(e) } }] }));
  const failed = (res.create || []).filter((r) => r.error);
  if (failed.length) {
    await websiteFetch(`/products/${product.id}`, { method: "PUT", body: JSON.stringify({ status: "draft" }) }).catch(() => {});
    return { id: product.id, link: product.permalink, warning: `${failed.length} size(s) couldn’t be created (${failed[0].error!.message}), so it was saved as a draft. Fix it in the website admin.` };
  }
  return { id: product.id, link: product.permalink };
}

// ─── order prices ────────────────────────────────────────────────────────────

const PRICING_FIELDS = "id,status,total,total_tax,line_items,shipping_lines,fee_lines,meta_data";

/** An order with the fields needed to show and change its prices. */
export async function getWebsiteOrderForPricing(websiteId: number): Promise<WebsitePricingOrder> {
  return websiteFetch<WebsitePricingOrder>(`/orders/${websiteId}?_fields=${PRICING_FIELDS}`);
}

/** Apply a price change; the website recalculates the total. Returns the order as saved. */
export async function putWebsiteOrderPrices(websiteId: number, payload: Record<string, unknown>): Promise<WebsitePricingOrder> {
  return websiteFetch<WebsitePricingOrder>(`/orders/${websiteId}?_fields=${PRICING_FIELDS}`, { method: "PUT", body: JSON.stringify(payload) });
}

/** A private note in the order's history (never emailed to the customer). */
export async function addWebsiteOrderNote(websiteId: number, note: string): Promise<void> {
  await websiteFetch(`/orders/${websiteId}/notes`, { method: "POST", body: JSON.stringify({ note, customer_note: false }) });
}
