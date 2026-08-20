import { getOwnedManagedBook } from "@/lib/book-service";
import { permanentlyDeleteBook, safeBookId } from "@/lib/library";
import { getRequestSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const session = await getRequestSession(request);
    if (!session) return new Response("请先登录", { status: 401 });
    const formData = await request.formData();
    const id = safeBookId(String(formData.get("id") ?? ""));
    const book = await getOwnedManagedBook(session.user.id, id);
    if (!book) throw new Error("not found");
    await permanentlyDeleteBook(session.user.id, id);
    return new Response(null, { status: 303, headers: { Location: `/?status=${encodeURIComponent("电子书及其转换文件已永久删除")}` } });
  } catch {
    return new Response(null, { status: 303, headers: { Location: `/?status=${encodeURIComponent("error:删除失败，书籍可能已经不存在")}` } });
  }
}
