import { getManagedBooks } from "@/lib/book-service";
import { getRequestSession } from "@/lib/session";
import { getLoadStatus } from "@/lib/load-status";

export const runtime = "nodejs";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

export async function GET(request: Request) {
  const session = await getRequestSession(request);
  if (!session) return new Response(null, { status: 303, headers: { Location: "/login?returnTo=%2Fkindle" } });
  const url = new URL(request.url);
  const load = getLoadStatus();
  const query = (url.searchParams.get("q") ?? "").trim();
  const allBooks = await getManagedBooks(session.user.id);
  const folded = query.toLocaleLowerCase();
  const books = query
    ? allBooks.filter((book) => `${book.title} ${book.authors.join(" ")}`.toLocaleLowerCase().includes(folded))
    : allBooks;

  const items = books.map((book) => {
    const cover = book.coverFile
      ? `<img class="cover" src="/api/covers/${encodeURIComponent(book.id)}" alt="">`
      : `<div class="cover blank">${escapeHtml(book.title.slice(0, 4))}</div>`;
    return `<li class="book">
      ${cover}
      <strong class="title">${escapeHtml(book.title)}</strong>
      <small>${escapeHtml(book.authors.join("、"))}</small>
      <small>${book.retained ? (book.accessMode === "shared" ? "管理员共享 · 长期保留" : "管理员保留") : `剩余约 ${Math.max(1, Math.ceil((Date.parse(book.expiresAt) - Date.now()) / 60000))} 分钟`}</small>
      <div class="downloads">
        ${book.formats.azw3 ? `<a class="download primary" title="下载 AZW3" href="/api/books/${encodeURIComponent(book.id)}/azw3">AZW3</a>` : ""}
        ${book.formats.mobi ? `<a class="download" title="下载 MOBI" href="/api/books/${encodeURIComponent(book.id)}/mobi">MOBI</a>` : ""}
      </div>
    </li>`;
  }).join("");

  const empty = query ? "没有找到" : "书架还是空的";
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Kindle 书架</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#f2f0ea;color:#111;font-family:Arial,"Microsoft YaHei",sans-serif;font-size:18px;line-height:1.45}
    .page{max-width:720px;margin:0 auto;padding:18px}.head{padding:5px 0 17px;border-bottom:2px solid #111;overflow:hidden}
    h1{float:left;margin:0;font-family:Georgia,"STSong",serif;font-size:31px}.count{float:right;margin:8px 0 0;font-size:14px}
    .search{margin:20px 0;white-space:nowrap}.search input{width:73%;height:46px;padding:8px;border:2px solid #333;background:#fff;font-size:18px}
    .search button{width:25%;height:46px;border:2px solid #111;background:#111;color:#fff;font-size:18px;font-weight:bold}
    .shelf{margin:0;padding:20px 7px 28px;background:#fff;border:1px solid #888;border-bottom:18px solid #654c38;list-style:none;text-align:left}
    .book{display:inline-block;width:48%;min-height:322px;padding:12px 8px 18px;vertical-align:top;text-align:center}
    .cover{display:block;width:120px;height:180px;margin:0 auto 12px;border:1px solid #444;object-fit:cover;box-shadow:-4px 4px 0 #aaa}
    .blank{padding:58px 8px;background:#ddd;font-family:Georgia,"STSong",serif;line-height:1.5}
    .title{display:block;font-family:Georgia,"STSong",serif;font-size:19px;line-height:1.3}.book small{display:block;margin-top:5px;font-size:13px}
    .downloads{margin-top:12px}.download{display:inline-block;min-width:82px;height:46px;margin:0 3px 6px;padding:0 9px;border:2px solid #111;color:#111;background:#fff;text-align:center;text-decoration:none;font-size:15px;font-weight:bold;line-height:42px}
    .download.primary{background:#111;color:#fff}.empty{padding:80px 10px;background:#fff;border:1px solid #888;border-bottom:18px solid #654c38;text-align:center;font-family:Georgia,"STSong",serif;font-size:24px}
    .foot{margin:32px 0 10px;padding-top:18px;border-top:1px solid #888;font-size:13px;text-align:center}
    .warning{margin:16px 0;padding:12px;border:2px solid #7a4f2b;background:#fff8df;font-size:14px}.load{margin:12px 0;padding:8px 10px;border:1px solid #666;background:#fff;font-size:13px;font-weight:bold}
  </style>
</head>
<body><div class="page">
  <div class="head"><h1>我的书架</h1><p class="count">${books.length} 本</p></div>
  <p class="warning">仅可上传和下载拥有合法权利的文件。这里合并显示 ${escapeHtml(session.user.email)} 自己的书籍，以及管理员明确授权的保留书籍。</p>
  <p class="load">服务器状态：${escapeHtml(load.label)} · ${escapeHtml(load.detail)}</p>
  <form class="search" action="/kindle" method="get"><input name="q" value="${escapeHtml(query)}" placeholder="搜索书名或作者"><button type="submit">搜索</button></form>
  ${books.length ? `<ol class="shelf">${items}</ol>` : `<div class="empty">${empty}</div>`}
  <p class="foot">HTTPS 私有书架 · 跨账户书籍仅由管理员授权</p>
</div></body></html>`;

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
