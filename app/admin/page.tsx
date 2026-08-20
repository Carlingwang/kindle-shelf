import Link from "next/link";
import { adminSignOutAction } from "@/app/auth/actions";
import {
  createAccountAction,
  resetPasswordAction,
  setBookVisibilityAction,
  setRetentionAction,
} from "@/app/admin/actions";
import { getAdminOverview } from "@/lib/admin";
import { requireAdminPageSession } from "@/lib/session";
import { AdminBatchUpload } from "@/app/admin/batch-upload";

export const dynamic = "force-dynamic";

function bytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / 1024 / 1024).toFixed(value < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function dateTime(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function duration(milliseconds?: number) {
  if (!milliseconds) return "—";
  return milliseconds < 1_000 ? `${milliseconds}ms` : `${(milliseconds / 1_000).toFixed(1)}s`;
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const session = await requireAdminPageSession();
  const overview = await getAdminOverview();
  const status = (await searchParams).status ?? "";
  const retainedUploads = overview.retainedUploads;

  return (
    <main className="admin-shell">
      <header className="masthead admin-masthead">
        <Link className="brand" href="/admin"><span className="brand-mark">A</span><span>Kindle 管理后台</span></Link>
        <div className="header-actions">
          <span className={`load-badge load-${overview.load.level}`} title={overview.load.detail}><span aria-hidden="true" />{overview.load.label}</span>
          <span className="admin-email">{session.user.email}</span>
          <form action={adminSignOutAction}><button className="sign-out-button" type="submit">退出</button></form>
        </div>
      </header>

      <section className="admin-intro">
        <div><p className="section-kicker">OVERVIEW</p><h1>运行与权限</h1></div>
        <p>跨用户书籍默认不可见；只有管理员保留的书籍，才能按“书籍 × 用户”逐项授权。</p>
      </section>

      {status && <p className={status.startsWith("error:") ? "notice notice-error" : "notice"} role="status">{status.replace(/^error:/, "")}</p>}

      <section className="metric-grid" aria-label="关键指标">
        <article><span>注册用户</span><strong>{overview.totals.users}</strong></article>
        <article><span>活跃会话</span><strong>{overview.totals.activeSessions}</strong></article>
        <article><span>当前书籍</span><strong>{overview.totals.books}</strong></article>
        <article><span>占用容量</span><strong>{bytes(overview.totals.bytes)}</strong></article>
      </section>

      <section className="admin-panel admin-batch-panel">
        <div className="admin-panel-heading"><div><p className="section-kicker">BATCH LIBRARY</p><h2>管理员批量上传</h2></div><span>默认无人可见 · 顺序转换</span></div>
        <p className="admin-help">一次选择多本书和可见用户。每本书单独上传、逐本转换，只写入管理员书库；未勾选的个人用户完全看不到。</p>
        <AdminBatchUpload users={overview.users.map((user) => ({ id: user.id, name: user.name, email: user.email }))} />
      </section>

      <section className="admin-panel">
        <div className="admin-panel-heading"><div><p className="section-kicker">CREATE ACCOUNT</p><h2>增加用户账号</h2></div><span>密码至少 10 个字符</span></div>
        <form action={createAccountAction} className="admin-inline-grid">
          <label>显示名称<input name="name" maxLength={80} required /></label>
          <label>邮箱<input type="email" name="email" inputMode="email" required /></label>
          <label>初始密码<input type="password" name="password" minLength={10} maxLength={128} autoComplete="new-password" required /></label>
          <button className="primary-button" type="submit">创建账号</button>
        </form>
      </section>

      <section className="admin-panel">
        <div className="admin-panel-heading"><div><p className="section-kicker">USERS</p><h2>账号、密码与保留权限</h2></div><span>{overview.users.length} 位用户</span></div>
        <div className="table-scroll"><table>
          <thead><tr><th>用户</th><th>注册/会话</th><th>书籍/容量</th><th>保存策略</th><th>重置密码</th></tr></thead>
          <tbody>{overview.users.length ? overview.users.map((user) => <tr key={user.id}>
            <td><strong>{user.name}</strong><small>{user.email}</small></td>
            <td>{dateTime(user.createdAt)}<small>{user.activeSessions} 个活跃会话</small></td>
            <td>{user.bookCount} 本 · {bytes(user.totalBytes)}<small>最近 {dateTime(user.lastUploadAt)}</small></td>
            <td>
              <form action={setRetentionAction}>
                <input type="hidden" name="userId" value={user.id} />
                <input type="hidden" name="enabled" value={user.retentionEnabled ? "0" : "1"} />
                <button className={user.retentionEnabled ? "admin-toggle is-on" : "admin-toggle"} type="submit">
                  {user.retentionEnabled ? "长期保留：开启" : "一小时删除"}
                </button>
              </form>
            </td>
            <td>
              <form action={resetPasswordAction} className="password-reset-form">
                <input type="hidden" name="userId" value={user.id} />
                <input type="password" name="newPassword" minLength={10} maxLength={128} placeholder="新密码" autoComplete="new-password" required />
                <button type="submit">修改</button>
              </form>
            </td>
          </tr>) : <tr><td colSpan={5} className="empty-row">还没有普通用户注册</td></tr>}</tbody>
        </table></div>
      </section>

      <section className="admin-panel">
        <div className="admin-panel-heading"><div><p className="section-kicker">BOOK VISIBILITY</p><h2>保留书籍显示范围</h2></div><span>点击用户按钮切换显示</span></div>
        <p className="admin-help">每一行是一本文档。绿色用户表示该书会合并显示在他的书架中；管理员书库的书默认对全部个人用户隐藏。</p>
        <div className="table-scroll"><table>
          <thead><tr><th>书籍</th><th>上传者</th><th>转换耗时</th><th>显示给</th></tr></thead>
          <tbody>{retainedUploads.length ? retainedUploads.map((upload) => <tr key={`${upload.ownerId}-${upload.id}`}>
            <td><strong>{upload.title}</strong><small>{upload.authors.join("、")}</small></td>
            <td>{upload.isAdminUpload ? "管理员书库" : upload.ownerEmail}<small>{upload.isAdminUpload ? "批量上传" : "长期保留"}</small></td>
            <td>{duration(upload.processing?.totalMs)}<small>{upload.processing?.onlineLookup ? `联网 ${duration(upload.processing.lookupMs)}` : "未联网"}</small></td>
            <td><div className="visibility-list">
              {overview.users.filter((user) => user.id !== upload.ownerId).map((user) => {
                const visible = upload.visibleTo.includes(user.id);
                return <form action={setBookVisibilityAction} key={user.id}>
                  <input type="hidden" name="targetUserId" value={user.id} />
                  <input type="hidden" name="ownerId" value={upload.ownerId} />
                  <input type="hidden" name="bookId" value={upload.id} />
                  <input type="hidden" name="visible" value={visible ? "0" : "1"} />
                  <button className={visible ? "visibility-chip is-visible" : "visibility-chip"} type="submit">{user.name}</button>
                </form>;
              })}
              {overview.users.every((user) => user.id === upload.ownerId) && <small>暂无其他用户</small>}
            </div></td>
          </tr>) : <tr><td colSpan={4} className="empty-row">管理员批量上传，或为个人用户开启长期保留后，书籍会出现在这里</td></tr>}</tbody>
        </table></div>
      </section>

      <section className="admin-panel">
        <div className="admin-panel-heading"><div><p className="section-kicker">UPLOADS</p><h2>全部当前书籍</h2></div><span>最多显示 100 条</span></div>
        <div className="table-scroll"><table>
          <thead><tr><th>书籍</th><th>上传者</th><th>容量</th><th>上传时间</th><th>保存/耗时</th></tr></thead>
          <tbody>{overview.uploads.length ? overview.uploads.map((upload) => <tr key={`${upload.ownerEmail}-${upload.id}`}>
            <td><strong>{upload.title}</strong><small>{upload.authors.join("、")}</small></td><td>{upload.isAdminUpload ? "管理员书库" : upload.ownerEmail}</td><td>{bytes(upload.totalBytes)}</td><td>{dateTime(upload.createdAt)}</td><td>{upload.retained ? "长期保留" : dateTime(upload.expiresAt)}<small>转换 {duration(upload.processing?.totalMs)}</small></td>
          </tr>) : <tr><td colSpan={5} className="empty-row">当前没有电子书</td></tr>}</tbody>
        </table></div>
      </section>

      <footer className="admin-footer">
        状态采样：1 分钟系统负载 {overview.load.oneMinuteLoad.toFixed(2)}，正在转换 {overview.load.activeConversions} 个任务；修改密码会撤销该用户已有会话。
      </footer>
    </main>
  );
}
