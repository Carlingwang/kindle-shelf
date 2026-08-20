import Link from "next/link";
import { redirect } from "next/navigation";
import { signInAction, signUpAction } from "@/app/auth/actions";
import { getLoadStatus } from "@/lib/load-status";
import { getPageSession, safeReturnTo } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; returnTo?: string; mode?: string }>;
}) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  if (await getPageSession()) redirect(returnTo);
  const registering = params.mode === "register";
  const load = getLoadStatus();
  const switchHref = registering
    ? `/login?returnTo=${encodeURIComponent(returnTo)}`
    : `/login?mode=register&returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <main className="auth-shell">
      <header className="auth-heading">
        <span className="brand-mark">K</span>
        <div><p className="section-kicker">PRIVATE LIBRARY</p><h1>Kindle 临时书架</h1></div>
      </header>
      <section className="rights-warning" role="note">
        <strong>版权与使用提示</strong>
        <p>只允许上传你本人拥有合法权利的电子书。普通上传及相关文件会在一小时后永久删除；管理员可保留指定账户，并把其中的书籍逐本授权给指定用户。</p>
      </section>
      <p className={`load-badge load-${load.level}`} title={load.detail}>
        <span aria-hidden="true" />服务器状态：{load.label}
      </p>
      {params.error && <p className="notice notice-error" role="alert">{params.error}</p>}
      <form action={registering ? signUpAction : signInAction} className="auth-card auth-card-single">
        <input type="hidden" name="returnTo" value={returnTo} />
        <p className="section-kicker">{registering ? "REGISTER" : "SIGN IN"}</p>
        <h2>{registering ? "创建账户" : "邮箱登录"}</h2>
        {registering && (
          <label className="field-label">显示名称<input name="name" autoComplete="name" maxLength={80} /></label>
        )}
        <label className="field-label">邮箱<input type="email" name="email" autoComplete="email" inputMode="email" required /></label>
        <label className="field-label">密码 {registering && <span>至少 10 个字符</span>}
          <input type="password" name="password" autoComplete={registering ? "new-password" : "current-password"} minLength={10} maxLength={128} required />
        </label>
        <button className="primary-button" type="submit">{registering ? "注册并登录" : "登录书架"}</button>
        <p className="auth-switch">
          {registering ? "已有账户？" : "还没有账户？"} <Link href={switchHref}>{registering ? "返回登录" : "创建账户"}</Link>
        </p>
      </form>
      <p className="admin-entry"><Link href="/admin/login">管理员入口</Link></p>
    </main>
  );
}
