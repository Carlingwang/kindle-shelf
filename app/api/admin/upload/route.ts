import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isAdminEmail } from "@/lib/admin-auth";
import { replaceBookGrants, setRetentionEnabled } from "@/lib/access-control";
import { authDatabase } from "@/lib/auth";
import { processBook } from "@/lib/book-service";
import {
  ALLOWED_EXTENSIONS,
  cleanFilename,
  ensureLibrary,
  extensionOf,
  userStorage,
} from "@/lib/library";
import { withTrackedConversion } from "@/lib/load-status";
import { getRequestSession } from "@/lib/session";

export const runtime = "nodejs";

const MAX_BOOK_SIZE = 100 * 1024 * 1024;
const MAX_TARGET_USERS = 200;

class InputError extends Error {}

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function validateTargetUsers(values: FormDataEntryValue[]) {
  const ids = [...new Set(values.map((value) => String(value)).filter(Boolean))];
  if (ids.length === 0) throw new InputError("请至少选择一个可见用户");
  if (ids.length > MAX_TARGET_USERS) throw new InputError(`一次最多选择 ${MAX_TARGET_USERS} 个用户`);
  const findUser = authDatabase.prepare('SELECT id, email FROM "user" WHERE id = ?');
  for (const id of ids) {
    const row = findUser.get(id) as { id: string; email: string } | undefined;
    if (!row || isAdminEmail(row.email)) throw new InputError("可见用户列表中包含无效账号");
  }
  return ids;
}

export async function POST(request: Request) {
  let uploadDir = "";
  try {
    const session = await getRequestSession(request);
    if (!session || !isAdminEmail(session.user.email)) return json({ error: "无管理员权限" }, 403);
    const expectedOrigin = new URL(process.env.BETTER_AUTH_URL ?? request.url).origin;
    const requestOrigin = request.headers.get("origin");
    if (requestOrigin && requestOrigin !== expectedOrigin) return json({ error: "请求来源无效" }, 403);

    const formData = await request.formData();
    if (formData.get("rightsConfirmed") !== "yes") return json({ error: "请确认上传内容的合法权利" }, 400);
    const targetUserIds = validateTargetUsers(formData.getAll("targetUserId"));
    const file = formData.get("book");
    if (!(file instanceof File) || file.size === 0) return json({ error: "请选择电子书" }, 400);
    if (file.size > MAX_BOOK_SIZE) return json({ error: "单本电子书不能超过 100 MB" }, 413);
    const filename = cleanFilename(file.name);
    if (!filename || !ALLOWED_EXTENSIONS.has(extensionOf(filename))) {
      return json({ error: "只支持 EPUB、MOBI 或 AZW3" }, 415);
    }

    setRetentionEnabled(session.user.id, true);
    await ensureLibrary(session.user.id);
    uploadDir = path.join(userStorage(session.user.id).workDir, `admin-upload-${randomUUID()}`);
    await fs.mkdir(uploadDir, { recursive: true });
    const sourcePath = path.join(uploadDir, filename);
    const sourceStream = Readable.fromWeb(
      file.stream() as unknown as import("node:stream/web").ReadableStream,
    );
    await pipeline(sourceStream, createWriteStream(sourcePath, { flags: "wx", mode: 0o600 }));

    const book = await withTrackedConversion(() => processBook({
      ownerId: session.user.id,
      sourcePath,
      sourceName: filename,
      fetchMissing: formData.get("fetchMissing") === "1",
    }));
    replaceBookGrants(session.user.id, book.id, targetUserIds);
    return json({
      ok: true,
      book: {
        id: book.id,
        title: book.title,
        authors: book.authors,
        seconds: Math.max(1, Math.round((book.processing?.totalMs ?? 0) / 1_000)),
      },
      visibleUserCount: targetUserIds.length,
    });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "上传或转换失败" },
      error instanceof InputError ? 400 : 500,
    );
  } finally {
    if (uploadDir) await fs.rm(uploadDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
