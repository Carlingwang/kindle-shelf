import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import os from "node:os";
import { getManagedBooks } from "@/lib/book-service";
import { FORMATS, isLocalRequest } from "@/lib/library";

export const dynamic = "force-dynamic";

function formatBytes(bytes?: number) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function getLanAddress() {
  const interfaces = os.networkInterfaces();
  const preferred = ["en0", "en1"];
  for (const name of [...preferred, ...Object.keys(interfaces)]) {
    for (const item of interfaces[name] ?? []) {
      if (item.family === "IPv4" && !item.internal && !item.address.startsWith("169.254.")) return item.address;
    }
  }
  return "这台 Mac 的局域网 IP";
}

type HomeProps = { searchParams: Promise<{ q?: string; status?: string }> };

export default async function Home({ searchParams }: HomeProps) {
  const params = await searchParams;
  const query = (params.q ?? "").trim();
  const status = params.status ?? "";
  const requestHeaders = await headers();
  const userAgent = requestHeaders.get("user-agent") ?? "";
  const host = requestHeaders.get("host") ?? "";
  const isLocalAdmin = isLocalRequest(new Request(`http://${host || "localhost"}/`, { headers: { host } }));
  const isKindle = /Kindle|Silk\/|KFTT|KFAPWI|Experimental WebKit/i.test(userAgent);
  if (isKindle) redirect(query ? `/kindle?q=${encodeURIComponent(query)}` : "/kindle");

  const allBooks = await getManagedBooks();
  const foldedQuery = query.toLocaleLowerCase();
  const books = query
    ? allBooks.filter((book) => `${book.title} ${book.authors.join(" ")}`.toLocaleLowerCase().includes(foldedQuery))
    : allBooks;
  const lanUrl = `http://${getLanAddress()}:8080`;

  return (
    <main className="site-shell">
      <header className="masthead">
        <Link className="brand" href="/" aria-label="返回书架首页">
          <span className="brand-mark">K</span><span>Kindle 书架</span>
        </Link>
        <div className="header-actions">
          <form className="search-form" action="/" method="get" role="search">
            <label htmlFor="q" className="visually-hidden">搜索书名或作者</label>
            <input id="q" name="q" defaultValue={query} placeholder="搜索书名或作者" />
            <button type="submit">搜索</button>
          </form>
          {isLocalAdmin && <a className="add-book-link" href="#upload">添加书籍</a>}
        </div>
      </header>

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
                  {isLocalAdmin && <div className="admin-actions"><a href={`/books/${book.id}/edit`}>编辑</a><a className="delete-link" href={`/delete?id=${book.id}`}>移出</a></div>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {isLocalAdmin && (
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
            <button type="submit" className="primary-button">添加到书架</button>
          </form>
        </section>
      )}

      <footer className="shelf-footer">
        <div className="kindle-address">
          <span>Kindle 访问地址</span>
          <strong>{lanUrl}</strong>
        </div>
        <div className="footer-notes">
          <span><i className="status-dot" />局域网共享中</span>
          <span>Mac 与 Kindle 保持在同一 Wi-Fi</span>
        </div>
      </footer>
    </main>
  );
}
