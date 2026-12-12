import { NextRequest, NextResponse } from "next/server";
import { websiteUrl, websiteBasicAuth, websiteConfigured } from "@/lib/integrations/env";

type WebsiteProduct = {
  id: number;
  name: string;
  price: string;
  regular_price: string;
  type: string;
  status: string;
  variations?: number[];
};

export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get("q") || "").trim();
  if (!q) return NextResponse.json({ products: [] });

  const base = websiteUrl();
  const auth = websiteBasicAuth();

  if (!websiteConfigured()) {
    return NextResponse.json({ products: [] });
  }

  try {
    const params = new URLSearchParams({ search: q, per_page: "10", status: "publish" });
    const res = await fetch(`${base}/api/dashboard/v1/products?${params}`, {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
      cache: "no-store",
    });

    if (!res.ok) return NextResponse.json({ products: [] });

    const raw = (await res.json()) as WebsiteProduct[];
    const products = Array.isArray(raw)
      ? raw.map((p) => ({
          id: p.id,
          name: p.name,
          price: Number(p.price || p.regular_price || 0),
          type: p.type,
          hasVariations: (p.variations?.length ?? 0) > 0,
        }))
      : [];

    return NextResponse.json({ products });
  } catch {
    return NextResponse.json({ products: [] });
  }
}
