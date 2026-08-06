import { getManagedBook } from "@/lib/book-service";
import { safeBookId } from "@/lib/library";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function DeletePage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const rawId = (await searchParams).id ?? "";
  let book = null;
  try { book = await getManagedBook(safeBookId(rawId)); } catch {}
  return (
    <main className="site-shell">
      <section className="confirm-card">
        <p className="section-kicker">确认移出</p>
        <h1>从共享书架移除？</h1>
        <p className="confirm-name">{book ? `${book.title} — ${book.authors.join("、")}` : "未找到电子书"}</p>
        <p>EPUB、MOBI、AZW3 会一起移出。文件会保留在程序的恢复备份中。</p>
        <form action="/api/delete" method="post">
          <input type="hidden" name="id" value={book?.id ?? ""} />
          <button className="danger-button" type="submit" disabled={!book}>确认移出</button>
          <Link className="cancel-link" href="/">取消</Link>
        </form>
      </section>
    </main>
  );
}
