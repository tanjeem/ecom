import { NextRequest, NextResponse } from "next/server";
import type { OrderStatus } from "@/lib/types/commerce";
import { dashboardCache } from "@/lib/cache";
import { STATUS_TO_WOO, isOrderStatus } from "@/lib/orderStatus";
import {
  clearWooOrderPathaoMeta,
  trashWooOrder,
  updateWooOrderPathaoStatus,
} from "@/lib/integrations/woocommerce";

function getWooBaseURL() {
  return (process.env.WOOCOMMERCE_URL || "").replace(/\/$/, "");
}

function wooAuth() {
  return Buffer.from(
    `${process.env.WOOCOMMERCE_CONSUMER_KEY}:${process.env.WOOCOMMERCE_CONSUMER_SECRET}`,
  ).toString("base64");
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const wooId = id.replace(/^#/, ""); // strip leading # if present
  const numericWooId = Number(wooId);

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
    let wooStatus: string | undefined;

    if (wantsStatus) {
      const targetWooStatus = STATUS_TO_WOO[body.status as OrderStatus];
      // Clear legacy _threadops_status override and write the target WooCommerce status
      const metaData = [{ key: "_threadops_status", value: "" }];
      const res = await fetch(`${getWooBaseURL()}/api/dashboard/v1/orders/${wooId}`, {
        method: "PUT",
        headers: {
          Authorization: `Basic ${wooAuth()}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ status: targetWooStatus, meta_data: metaData }),
        cache: "no-store",
      });
      const data = (await res.json()) as { id?: number; status?: string; message?: string };
      if (!res.ok) {
        return NextResponse.json(
          { error: data.message || `WooCommerce error ${res.status}` },
          { status: res.status },
        );
      }
      wooStatus = data.status;
    }

    if (wantsClear && Number.isInteger(numericWooId) && numericWooId > 0) {
      await clearWooOrderPathaoMeta(numericWooId);
    } else if (wantsPathao && Number.isInteger(numericWooId) && numericWooId > 0) {
      await updateWooOrderPathaoStatus(numericWooId, body.pathaoStatus!.trim());
    }

    dashboardCache.clear();
    return NextResponse.json({
      id: wooId,
      ...(wantsStatus ? { status: body.status, wooStatus } : {}),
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
  const wooId = Number(id.replace(/^#/, ""));
  if (!Number.isInteger(wooId) || wooId <= 0) {
    return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });
  }
  try {
    await trashWooOrder(wooId);
    dashboardCache.clear();
    return NextResponse.json({ id: String(wooId), trashed: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to move order to Trash" },
      { status: 500 },
    );
  }
}
