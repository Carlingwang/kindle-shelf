import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getOwnedManagedBook } from "@/lib/book-service";
import { FORMATS, safeBookId } from "@/lib/library";
import { requirePageSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function EditBookPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { id } = await params;
  const session = await requirePageSession(`/books/${id}/edit`);
  const book = await getOwnedManagedBook(session.user.id, safeBookId(id));
  if (!book) notFound();
  const status = (await searchParams).status ?? "";

  return (
    <main className="site-shell">
      <header className="masthead"><Link className="brand" href="/"><span className="brand-mark">K</span><span>Kindle 书架</span></Link></header>
      <section className="edit-layout">
        <div className="edit-cover-column">
          {book.coverFile ? <Image unoptimized width={210} height={315} className="edit-cover" src={`/api/covers/${book.id}`} alt={`${book.title}封面`} /> : <div className="edit-cover cover-placeholder">暂无封面</div>}
          <p>当前文件名</p>
          <ul className="current-files">
            {FORMATS.map((format) => book.formats[format] ? <li key={format}><strong>{format.toUpperCase()}</strong> {book.formats[format]}</li> : null)}
          </ul>
        </div>
        <div className="edit-main">
          <p className="section-kicker">书籍信息</p>
          <h1>检查并写回电子书</h1>
          <p className="edit-intro">保存后会重新生成三种格式，并把书名、作者、封面等信息真正写进每个文件，而不只是改网页显示。</p>
          <p className="notice">{book.retained ? "此账户已由管理员设为保留账户，保存后书籍仍会长期保留。" : "编辑不会延长保存期限；本书仍会在最初上传一小时后永久删除。"}</p>
          {status && <p className={status.startsWith("error:") ? "notice notice-error" : "notice"}>{status.replace(/^error:/, "")}</p>}
          <form className="metadata-form" action={`/api/books/${book.id}/metadata`} method="post" encType="multipart/form-data">
            <label className="field-label">书名<input name="title" defaultValue={book.title} required /></label>
            <label className="field-label">作者 <span>多人可用 &amp; 分隔</span><input name="authors" defaultValue={book.authors.join(" & ")} required /></label>
            <div className="field-pair">
              <label className="field-label">出版社<input name="publisher" defaultValue={book.publisher ?? ""} /></label>
              <label className="field-label">语言<input name="language" defaultValue={book.language ?? "zh"} placeholder="zh" /></label>
            </div>
            <label className="field-label">ISBN<input name="isbn" defaultValue={book.isbn ?? ""} inputMode="numeric" /></label>
            <label className="field-label">简介<textarea name="description" rows={6} defaultValue={book.description ?? ""} /></label>
            <label className="field-label">更换封面 <span>不选择则保留当前封面</span><input type="file" name="cover" accept="image/jpeg,image/png,image/webp" /></label>
            <label className="check-label"><input type="checkbox" name="refresh" value="1" /> 再联网补全仍缺失的信息</label>
            <button className="primary-button metadata-submit" type="submit">保存并重新生成三种格式</button>
            <Link className="back-link" href="/">返回书架</Link>
          </form>
          <div className="verification-box">
            <strong>上次转换校验</strong>
            <ul>{FORMATS.map((format) => {
              const item = book.verification?.[format];
              return <li key={format}>{format.toUpperCase()}：{item ? `${item.readable ? "正文完整" : "需检查"}，封面${item.hasCover ? "已内嵌" : "未检测到"}` : "旧文件，保存后会自动校验"}</li>;
            })}</ul>
          </div>
        </div>
      </section>
    </main>
  );
}
