import fs from "node:fs/promises";
import path from "node:path";
import { getManagedBook } from "@/lib/book-service";
import { COVER_DIR, LIBRARY_DIR, ORIGINALS_DIR, isLocalRequest, removeBookFromCatalog, safeBookId } from "@/lib/library";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (!isLocalRequest(request)) return new Response("删除功能只允许在运行程序的 Mac 上使用", { status: 403 });
    const formData = await request.formData();
    const id = safeBookId(String(formData.get("id") ?? ""));
    const book = await getManagedBook(id);
    if (!book) throw new Error("not found");
    const deletedDir = path.join(ORIGINALS_DIR, id, `deleted-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    await fs.mkdir(deletedDir, { recursive: true });
    for (const filename of Object.values(book.formats)) {
      await fs.rename(path.join(LIBRARY_DIR, filename), path.join(deletedDir, filename)).catch(() => undefined);
    }
    if (book.coverFile) await fs.rename(path.join(COVER_DIR, book.coverFile), path.join(deletedDir, book.coverFile)).catch(() => undefined);
    await removeBookFromCatalog(id);
    return new Response(null, { status: 303, headers: { Location: `/?status=${encodeURIComponent("电子书已移出书架，并保留在可恢复备份中")}` } });
  } catch {
    return new Response(null, { status: 303, headers: { Location: `/?status=${encodeURIComponent("error:删除失败，书籍可能已经不存在")}` } });
  }
}
