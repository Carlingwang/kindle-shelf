import fs from "node:fs/promises";
import { getManagedBook } from "@/lib/book-service";
import { ALLOWED_EXTENSIONS, BookFormat, cleanFilename, safeBookFilePath, safeBookId } from "@/lib/library";
import { getRequestSession } from "@/lib/session";

export const runtime = "nodejs";

const MIME_TYPES: Record<BookFormat, string> = {
  epub: "application/epub+zip",
  mobi: "application/x-mobipocket-ebook",
  azw3: "application/x-mobipocket-ebook",
};

export async function GET(request: Request, context: { params: Promise<{ id: string; format: string }> }) {
  try {
    const session = await getRequestSession(request);
    if (!session) return new Response("请先登录", { status: 401 });
    const { id, format: requestedFormat } = await context.params;
    const book = await getManagedBook(session.user.id, safeBookId(id));
    const format = requestedFormat.toLowerCase() as BookFormat;
    if (!book || !ALLOWED_EXTENSIONS.has(format)) throw new Error("not found");
    const filename = book.formats[format];
    if (!filename) throw new Error("not found");
    const safeFilename = cleanFilename(filename);
    if (safeFilename !== filename) throw new Error("invalid filename");
    const fullPath = safeBookFilePath(book.ownerId, safeFilename);
    const [data, stat] = await Promise.all([fs.readFile(fullPath), fs.stat(fullPath)]);
    const asciiFallback = `kindle-${book.id}.${format}`;
    return new Response(data, {
      headers: {
        "Content-Type": MIME_TYPES[format],
        "Content-Length": String(stat.size),
        "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("找不到这个格式的电子书", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
