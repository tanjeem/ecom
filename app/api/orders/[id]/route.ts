import { NextRequest, NextResponse } from "next/server";
import { websiteUrl, websiteBasicAuth } from "@/lib/integrations/env";
import type { OrderStatus } from "@/lib/types/commerce";
import { dashboardCache } from "@/lib/cache";
import { STATUS_TO_WEBSITE, isOrderStatus } from "@/lib/orderStatus";
import {
  clearWebsiteOrderPathaoMeta,
  trashWebsiteOrder,
  updateWebsiteOrderPathaoStatus,
} from "@/lib/integrations/website";

function getWebsiteBaseURL() {
  return websiteUrl();
}

function websiteAuth() {
  return websiteBasicAuth();
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const websiteId = id.replace(/^#/, ""); // strip leading # if present
  const numericWebsiteId = Number(websiteId);

  let body: { status?: OrderStatus; pathaoStatus?: string; clearPathao?: boolean };
  try {
    body = (await request.json()) as { status?: OrderStatus; pathaoStatus?: string; clearPathao?: boolean };
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const wantsStatus = body.status !== undefined;
  const wantsPathao = typeof body.pathaoStatus === "string" && body.pathaoStatus.trim() !== "";
  const wantsClear = body.clearPathao === true;

  if (!wantsStatus && !wantsPathao && !wantsClear) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  if (wantsStatus && !isOrderStatus(body.status as string)) {
    return NextResponse.json({ error: `Invalid status: ${body.status}` }, { status: 400 });
  }

  try {
    let websiteStatus: string | undefined;

    if (wantsStatus) {
      const targetWebsiteStatus = STATUS_TO_WEBSITE[body.status as OrderStatus];
      // Clear legacy _threadops_status override and write the target website status
      const metaData = [{ key: "_threadops_status", value: "" }];
      const res = await fetch(`${getWebsiteBaseURL()}/api/dashboard/v1/orders/${websiteId}`, {
        method: "PUT",
        headers: {
          Authorization: `Basic ${websiteAuth()}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ status: targetWebsiteStatus, meta_data: metaData }),
        cache: "no-store",
      });
      const data = (await res.json()) as { id?: number; status?: string; message?: string };
      if (!res.ok) {
        return NextResponse.json(
          { error: data.message || `Website error ${res.status}` },
          { status: res.status },
        );
      }
      websiteStatus = data.status;
    }

    if (wantsClear && Number.isInteger(numericWebsiteId) && numericWebsiteId > 0) {
      await clearWebsiteOrderPathaoMeta(numericWebsiteId);
    } else if (wantsPathao && Number.isInteger(numericWebsiteId) && numericWebsiteId > 0) {
      await updateWebsiteOrderPathaoStatus(numericWebsiteId, body.pathaoStatus!.trim());
    }

    dashboardCache.clear();
    return NextResponse.json({
      id: websiteId,
      ...(wantsStatus ? { status: body.status, websiteStatus } : {}),
      ...(wantsClear ? { pathaoStatus: "Not Booked", pathaoConsignment: "" } : {}),
      ...(!wantsClear && wantsPathao ? { pathaoStatus: body.pathaoStatus!.trim() } : {}),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Update failed" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const websiteId = Number(id.replace(/^#/, ""));
  if (!Number.isInteger(websiteId) || websiteId <= 0) {
    return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });
  }
  try {
    await trashWebsiteOrder(websiteId);
    dashboardCache.clear();
    return NextResponse.json({ id: String(websiteId), trashed: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to move order to Trash" },
      { status: 500 },
    );
  }
}
