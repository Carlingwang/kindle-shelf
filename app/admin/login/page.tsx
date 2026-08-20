import Link from "next/link";
import { redirect } from "next/navigation";
import { adminSignInAction } from "@/app/auth/actions";
import { isAdminEmail } from "@/lib/admin-auth";
import { getLoadStatus } from "@/lib/load-status";
import { getPageSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const session = await getPageSession();
  if (session && isAdminEmail(session.user.email)) redirect("/admin");
  const load = getLoadStatus();

  return (
    <main className="auth-shell admin-auth-shell">
      <header className="auth-heading">
        <span className="brand-mark">A</span>
        <div><p className="section-kicker">ADMIN CONSOLE</p><h1>管理员登录</h1></div>
      </header>
      <p className={`load-badge load-${load.level}`} title={load.detail}>
        <span aria-hidden="true" />服务器状态：{load.label}
      </p>
      {params.error && <p className="notice notice-error" role="alert">{params.error}</p>}
      <form action={adminSignInAction} className="auth-card auth-card-single">
        <p className="section-kicker">ADMIN ONLY</p><h2>管理控制台</h2>
        <label className="field-label">管理员邮箱<input type="email" name="email" autoComplete="username" inputMode="email" required /></label>
        <label className="field-label">密码<input type="password" name="password" autoComplete="current-password" minLength={10} maxLength={128} required /></label>
        <button className="primary-button" type="submit">登录管理后台</button>
      </form>
      <p className="admin-entry"><Link href="/login">返回用户登录</Link></p>
    </main>
  );
}
