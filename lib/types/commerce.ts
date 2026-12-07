// "paid" is WooCommerce processing/pending; "returned" covers refunded and failed; "cancelled" is cancelled
export type OrderStatus = "paid" | "packed" | "dispatched" | "hold" | "returned" | "cancelled" | "completed";

export type CommerceOrder = {
  id: string;
  wooId: number;
  /** The order's page in the website admin. */
  adminUrl?: string;
  source: string;
  customer: string;
  phone: string;
  address: string;
  items: string;
  payment: string;
  status: OrderStatus;
  wooStatus?: string;
  courier: string;
  pathaoStatus: string;
  pathaoConsignment: string;
  payable: number;
  total: number;
  deliveryFee?: number;
  city: string;
  margin: string;
  notes: string;
  dateCreated?: string;
  /** Per-product lines, when the WooCommerce response included them */
  lineItems?: { name: string; quantity: number; total: number; size?: string; image?: string | null }[];
};

export type InboxOrderLineItem = {
  product: string;
  price: number;
  qty: number;
  productId?: number;
  variationId?: number;
};

export type InboxOrderInput = {
  name: string;
  phone: string;
  address: string;
  product: string;
  price: number;
  city?: string;
  productId?: number;
  variationId?: number;
  quantity?: number;
  items?: InboxOrderLineItem[];
  deliveryCharge?: number;
};

export type InventoryItem = {
  sku: string;
  name: string;
  color: string;
  sizes: Record<"XS" | "S" | "M" | "L" | "XL", number>;
  forecast: string;
};

export type ConfigStatus = {
  woocommerce: boolean;
  pathao: boolean;
  pathaoBookingDefaults: boolean;
};
