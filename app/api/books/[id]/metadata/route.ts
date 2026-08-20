import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { bestSourceFor, getOwnedManagedBook, processBook } from "@/lib/book-service";
import { coverPathFor, safeBookId, userStorage } from "@/lib/library";
import { getRequestSession } from "@/lib/session";

export const runtime = "nodejs";
const MAX_COVER_SIZE = 12 * 1024 * 1024;

function redirect(id: string, status: string) {
  return new Response(null, { status: 303, headers: { Location: `/books/${id}/edit?status=${encodeURIComponent(status)}` } });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let uploadDir = "";
  let id = "";
  try {
    const session = await getRequestSession(request);
    if (!session) return new Response("请先登录", { status: 401 });
    id = safeBookId((await context.params).id);
    const book = await getOwnedManagedBook(session.user.id, id);
    if (!book) return new Response("找不到这本书", { status: 404 });
    const source = await bestSourceFor(book);
    if (!source) return redirect(id, "error:没有可用于重新生成的源文件");
    const formData = await request.formData();
    const uploadedCover = formData.get("cover");
    let selectedCover = await coverPathFor(book) ?? undefined;
    if (uploadedCover instanceof File && uploadedCover.size > 0) {
      if (uploadedCover.size > MAX_COVER_SIZE) return redirect(id, "error:封面图片不能超过 12 MB");
      if (!/^image\/(jpeg|png|webp)$/i.test(uploadedCover.type) && !/\.(jpe?g|png|webp)$/i.test(uploadedCover.name)) {
        return redirect(id, "error:封面只支持 JPG、PNG 或 WEBP");
      }
      uploadDir = path.join(userStorage(session.user.id).workDir, `cover-upload-${randomUUID()}`);
      await fs.mkdir(uploadDir, { recursive: true });
      selectedCover = path.join(uploadDir, `cover${path.extname(uploadedCover.name) || ".jpg"}`);
      await fs.writeFile(selectedCover, Buffer.from(await uploadedCover.arrayBuffer()), { flag: "wx" });
    }

    await processBook({
      ownerId: session.user.id,
      sourcePath: source.path,
      sourceName: source.filename,
      existingBookId: id,
      coverPath: selectedCover,
      manualTitle: String(formData.get("title") ?? ""),
      manualAuthors: String(formData.get("authors") ?? ""),
      manualPublisher: String(formData.get("publisher") ?? ""),
      manualLanguage: String(formData.get("language") ?? ""),
      manualIsbn: String(formData.get("isbn") ?? ""),
      manualDescription: String(formData.get("description") ?? ""),
      fetchMissing: formData.get("refresh") === "1",
    });
    return redirect(id, "信息、封面和三种格式已重新写入，并通过完整性校验");
  } catch (error) {
    const message = error instanceof Error ? error.message : "保存失败，请重试";
    return id ? redirect(id, `error:${message}`) : new Response(message, { status: 400 });
  } finally {
    if (uploadDir) await fs.rm(uploadDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
