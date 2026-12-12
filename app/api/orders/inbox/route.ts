import { NextRequest, NextResponse } from "next/server";
import { createInboxWebsiteOrder } from "@/lib/integrations/website";
import type { InboxOrderInput } from "@/lib/types/commerce";
import { dashboardCache } from "@/lib/cache";

export async function POST(request: NextRequest) {
  try {
    const payload = (await request.json()) as InboxOrderInput;
    const order = await createInboxWebsiteOrder(payload);
    dashboardCache.clear();
    return NextResponse.json({ order }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to create website order" },
      { status: 400 },
    );
  }
}
