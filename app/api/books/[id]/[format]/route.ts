import fs from "node:fs/promises";
import path from "node:path";
import { getManagedBook } from "@/lib/book-service";
import { ALLOWED_EXTENSIONS, LIBRARY_DIR, BookFormat, cleanFilename, safeBookId } from "@/lib/library";

export const runtime = "nodejs";

const MIME_TYPES: Record<BookFormat, string> = {
  epub: "application/epub+zip",
  mobi: "application/x-mobipocket-ebook",
  azw3: "application/x-mobipocket-ebook",
};

export async function GET(_request: Request, context: { params: Promise<{ id: string; format: string }> }) {
  try {
    const { id, format: requestedFormat } = await context.params;
    const book = await getManagedBook(safeBookId(id));
    const format = requestedFormat.toLowerCase() as BookFormat;
    if (!book || !ALLOWED_EXTENSIONS.has(format)) throw new Error("not found");
    const filename = book.formats[format];
    if (!filename) throw new Error("not found");
    const safeFilename = cleanFilename(filename);
    if (safeFilename !== filename) throw new Error("invalid filename");
    const fullPath = path.join(LIBRARY_DIR, safeFilename);
    const [data, stat] = await Promise.all([fs.readFile(fullPath), fs.stat(fullPath)]);
    const asciiFallback = `kindle-${book.id}.${format}`;
    return new Response(data, {
      headers: {
        "Content-Type": MIME_TYPES[format],
        "Content-Length": String(stat.size),
        "Content-Disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("找不到这个格式的电子书", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
