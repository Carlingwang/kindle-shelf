import { getLoadStatus } from "@/lib/load-status";

export const runtime = "nodejs";

export async function GET() {
  return Response.json(getLoadStatus(), { headers: { "Cache-Control": "no-store" } });
}
