import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getManagedBooks } from "@/lib/book-service";
import { FORMATS } from "@/lib/library";
import { requirePageSession } from "@/lib/session";
import { signOutAction } from "@/app/auth/actions";
import { getLoadStatus } from "@/lib/load-status";
import { isRetentionEnabled } from "@/lib/access-control";

export const dynamic = "force-dynamic";

function formatBytes(bytes?: number) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function minutesRemaining(expiresAt: string) {
  return Math.max(1, Math.ceil((Date.parse(expiresAt) - Date.now()) / 60_000));
}

type HomeProps = { searchParams: Promise<{ q?: string; status?: string }> };

export default async function Home({ searchParams }: HomeProps) {
  const session = await requirePageSession("/");
  const load = getLoadStatus();
  const params = await searchParams;
  const query = (params.q ?? "").trim();
  const status = params.status ?? "";
  const requestHeaders = await headers();
  const userAgent = requestHeaders.get("user-agent") ?? "";
  const isKindle = /Kindle|Silk\/|KFTT|KFAPWI|Experimental WebKit/i.test(userAgent);
  if (isKindle) redirect(query ? `/kindle?q=${encodeURIComponent(query)}` : "/kindle");

  const allBooks = await getManagedBooks(session.user.id);
  const retentionEnabled = isRetentionEnabled(session.user.id);
  const foldedQuery = query.toLocaleLowerCase();
  const books = query
    ? allBooks.filter((book) => `${book.title} ${book.authors.join(" ")}`.toLocaleLowerCase().includes(foldedQuery))
    : allBooks;
  const kindleUrl = "https://kindle.lxykw.eu.org/kindle";

  return (
    <main className="site-shell">
      <header className="masthead">
        <Link className="brand" href="/" aria-label="返回书架首页">
          <span className="brand-mark">K</span><span>Kindle 书架</span>
        </Link>
        <div className="header-actions">
          <span className={`load-badge load-${load.level}`} title={load.detail}><span aria-hidden="true" />{load.label}</span>
          <form className="search-form" action="/" method="get" role="search">
            <label htmlFor="q" className="visually-hidden">搜索书名或作者</label>
            <input id="q" name="q" defaultValue={query} placeholder="搜索书名或作者" />
            <button type="submit">搜索</button>
          </form>
          <a className="add-book-link" href="#upload">添加书籍</a>
          <form action={signOutAction}><button className="sign-out-button" type="submit">退出</button></form>
        </div>
      </header>

      <section className="rights-warning" role="note">
        <strong>{retentionEnabled ? "管理员保留书库" : "临时私有书库"} · {session.user.email}</strong>
        <p>只允许上传你本人拥有合法权利的文件。普通上传一小时后永久删除；管理员可保留指定账户，并只向被明确授权的用户显示保留书籍。</p>
      </section>

      {status && (
        <p className={status.startsWith("error:") ? "notice notice-error" : "notice"} role="status">
          {status.replace(/^error:/, "")}
        </p>
      )}

      <section className="library" aria-labelledby="library-title">
        <div className="library-heading">
          <div>
            <p className="section-kicker">LIBRARY</p>
            <h1 id="library-title">{query ? `“${query}”` : "我的书架"}</h1>
          </div>
          <span className="book-count">{books.length} / {allBooks.length} 本</span>
        </div>

        {books.length === 0 ? (
          <div className="empty-shelf">
            <span className="empty-book">K</span>
            <h2>{query ? "没有找到" : "书架还是空的"}</h2>
            <p>{query ? "换一个书名或作者试试。" : "添加一本书，开始你的书架。"}</p>
          </div>
        ) : (
          <ol className="book-grid">
            {books.map((book) => (
              <li className="book-card" key={book.id}>
                <div className="cover-wrap">
                  {book.coverFile
                    ? <Image unoptimized width={156} height={234} className="book-cover" src={`/api/covers/${book.id}`} alt={`${book.title}封面`} />
                    : <div className="cover-placeholder"><span>{book.title.slice(0, 8)}</span></div>}
                </div>
                <div className="book-card-body">
                  <h2>{book.title}</h2>
                  <p className="book-author">{book.authors.join("、")}</p>
                  <p className="expiry-label">{book.retained ? (book.accessMode === "shared" ? "管理员共享 · 长期保留" : "管理员保留") : `剩余约 ${minutesRemaining(book.expiresAt)} 分钟`}</p>
                  <div className="format-actions">
                    {FORMATS.map((format) => {
                      const filename = book.formats[format];
                      if (!filename) return null;
                      const verification = book.verification?.[format];
                      return <a key={format} className={`format-download ${format === "azw3" ? "recommended" : ""}`} href={`/api/books/${book.id}/${format}`} download>
                        <strong>{format.toUpperCase()}</strong><span>{formatBytes(verification?.size)}</span>
                      </a>;
                    })}
                  </div>
                  {book.accessMode === "owner" && <div className="admin-actions"><a href={`/books/${book.id}/edit`}>编辑</a><a className="delete-link" href={`/delete?id=${book.id}`}>删除</a></div>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

        <section className="upload-panel" id="upload" aria-labelledby="upload-title">
          <div className="upload-copy">
            <p className="section-kicker">NEW BOOK</p>
            <h2 id="upload-title">添加书籍</h2>
          </div>
          <form action="/api/upload" method="post" encType="multipart/form-data" className="upload-form">
            <label className="field-label">电子书 <span>EPUB / MOBI / AZW3</span>
              <input type="file" name="book" accept=".epub,.mobi,.azw3" required />
            </label>
            <div className="field-pair">
              <label className="field-label">书名 <span>可留空</span><input name="title" placeholder="自动读取" /></label>
              <label className="field-label">作者 <span>可留空</span><input name="authors" placeholder="自动读取" /></label>
            </div>
            <label className="field-label">封面 <span>可留空</span>
              <input type="file" name="cover" accept="image/jpeg,image/png,image/webp" />
            </label>
            <label className="check-label"><input type="checkbox" name="fetchMissing" value="1" /> 联网补全缺失的书籍信息和封面（会增加等待时间）</label>
            <label className="rights-check"><input type="checkbox" name="rightsConfirmed" value="yes" required /> 我确认只上传本人拥有合法权利的文件，并理解文件保存期限由管理员策略决定。</label>
            <button type="submit" className="primary-button">添加到书架</button>
          </form>
        </section>

      <footer className="shelf-footer">
        <div className="kindle-address">
          <span>Kindle 访问地址</span>
          <strong>{kindleUrl}</strong>
        </div>
        <div className="footer-notes">
          <span><i className="status-dot" />HTTPS 私有访问</span>
          <span>自己的书籍 + 管理员明确授权的保留书籍</span>
        </div>
      </footer>
    </main>
  );
}
