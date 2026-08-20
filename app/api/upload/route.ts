import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { processBook } from "@/lib/book-service";
import {
  ALLOWED_EXTENSIONS,
  cleanFilename,
  ensureLibrary,
  extensionOf,
  userStorage,
} from "@/lib/library";
import { getRequestSession } from "@/lib/session";
import { withTrackedConversion } from "@/lib/load-status";

export const runtime = "nodejs";

const MAX_BOOK_SIZE = 100 * 1024 * 1024;
const MAX_COVER_SIZE = 12 * 1024 * 1024;

function redirect(status: string, bookId?: string) {
  const target = bookId ? `/books/${bookId}/edit` : "/";
  return new Response(null, {
    status: 303,
    headers: { Location: `${target}?status=${encodeURIComponent(status)}` },
  });
}

export async function POST(request: Request) {
  let uploadDir = "";
  try {
    const session = await getRequestSession(request);
    if (!session) return new Response("请先登录", { status: 401 });
    const formData = await request.formData();
    if (formData.get("rightsConfirmed") !== "yes") return redirect("error:请确认只上传你本人拥有合法权利的文件");
    const file = formData.get("book");
    const cover = formData.get("cover");
    if (!(file instanceof File) || file.size === 0) return redirect("error:请选择一本电子书");
    if (file.size > MAX_BOOK_SIZE) return redirect("error:电子书不能超过 100 MB");
    const filename = cleanFilename(file.name);
    const extension = extensionOf(filename);
    if (!filename || !ALLOWED_EXTENSIONS.has(extension)) return redirect("error:只支持 EPUB、MOBI 或 AZW3");

    await ensureLibrary(session.user.id);
    uploadDir = path.join(userStorage(session.user.id).workDir, `upload-${randomUUID()}`);
    await fs.mkdir(uploadDir, { recursive: true });
    const sourcePath = path.join(uploadDir, filename);
    await fs.writeFile(sourcePath, Buffer.from(await file.arrayBuffer()), { flag: "wx" });

    let coverPath: string | undefined;
    if (cover instanceof File && cover.size > 0) {
      if (cover.size > MAX_COVER_SIZE) return redirect("error:封面图片不能超过 12 MB");
      if (!/^image\/(jpeg|png|webp)$/i.test(cover.type) && !/\.(jpe?g|png|webp)$/i.test(cover.name)) {
        return redirect("error:封面只支持 JPG、PNG 或 WEBP");
      }
      coverPath = path.join(uploadDir, `cover${path.extname(cleanFilename(cover.name)) || ".jpg"}`);
      await fs.writeFile(coverPath, Buffer.from(await cover.arrayBuffer()), { flag: "wx" });
    }

    const book = await withTrackedConversion(() => processBook({
      ownerId: session.user.id,
      sourcePath,
      sourceName: filename,
      coverPath,
      manualTitle: String(formData.get("title") ?? ""),
      manualAuthors: String(formData.get("authors") ?? ""),
      fetchMissing: formData.get("fetchMissing") === "1",
    }));
    const seconds = Math.max(1, Math.round((book.processing?.totalMs ?? 0) / 1000));
    return redirect(`已生成三种格式，用时约 ${seconds} 秒`, book.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "上传或转换失败，请重试";
    return redirect(`error:${message}`);
  } finally {
    if (uploadDir) await fs.rm(uploadDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
