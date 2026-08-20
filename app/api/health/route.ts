export const runtime = "nodejs";

export async function GET() {
  return Response.json(
    { status: "ok", retentionSeconds: 3600 },
    { headers: { "Cache-Control": "no-store" } },
  );
}
