import { getOwnedManagedBook } from "@/lib/book-service";
import { safeBookId } from "@/lib/library";
import Link from "next/link";
import { requirePageSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DeletePage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const rawId = (await searchParams).id ?? "";
  const session = await requirePageSession(`/delete?id=${encodeURIComponent(rawId)}`);
  let book = null;
  try { book = await getOwnedManagedBook(session.user.id, safeBookId(rawId)); } catch {}
  return (
    <main className="site-shell">
      <section className="confirm-card">
        <p className="section-kicker">确认移出</p>
        <h1>永久删除这本书？</h1>
        <p className="confirm-name">{book ? `${book.title} — ${book.authors.join("、")}` : "未找到电子书"}</p>
        <p>EPUB、MOBI、AZW3、封面、转换日志和恢复备份会立即永久删除，无法恢复。</p>
        <form action="/api/delete" method="post">
          <input type="hidden" name="id" value={book?.id ?? ""} />
          <button className="danger-button" type="submit" disabled={!book}>确认永久删除</button>
          <Link className="cancel-link" href="/">取消</Link>
        </form>
      </section>
    </main>
  );
}
