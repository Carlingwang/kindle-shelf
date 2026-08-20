import fs from "node:fs/promises";
import { getManagedBook } from "@/lib/book-service";
import { coverPathFor, safeBookId } from "@/lib/library";
import { getRequestSession } from "@/lib/session";

export const runtime = "nodejs";

function imageType(data: Buffer) {
  if (data[0] === 0x89 && data[1] === 0x50) return "image/png";
  if (data[0] === 0x52 && data.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "image/jpeg";
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await getRequestSession(request);
    if (!session) return new Response("请先登录", { status: 401 });
    const { id } = await context.params;
    const book = await getManagedBook(session.user.id, safeBookId(id));
    if (!book) throw new Error("not found");
    const coverPath = await coverPathFor(book);
    if (!coverPath) throw new Error("not found");
    const data = await fs.readFile(coverPath);
    return new Response(data, {
      headers: {
        "Content-Type": imageType(data),
        "Content-Length": String(data.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("没有封面", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
