import { NextResponse } from "next/server";
import { hasEnv, requiredPathaoBookingEnv, requiredPathaoEnv, websiteConfigured } from "@/lib/integrations/env";

export async function GET() {
  return NextResponse.json({
    website: websiteConfigured(),
    pathao: hasEnv(requiredPathaoEnv),
    pathaoBookingDefaults: hasEnv(requiredPathaoBookingEnv),
  });
}
