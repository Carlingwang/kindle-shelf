"use server";

import { auth } from "@/lib/auth";
import { isAdminConfigured, isAdminEmail } from "@/lib/admin-auth";
import { consumeAuthAttempt } from "@/lib/auth-attempts";
import { safeReturnTo } from "@/lib/session";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

function loginError(message: string, returnTo: string, mode?: "register") {
  const modeParam = mode ? `&mode=${mode}` : "";
  return `/login?error=${encodeURIComponent(message)}&returnTo=${encodeURIComponent(returnTo)}${modeParam}`;
}

function adminLoginError(message: string) {
  return `/admin/login?error=${encodeURIComponent(message)}`;
}

async function checkAttempt() {
  const requestHeaders = await headers();
  const ip = requestHeaders.get("x-real-ip") ?? requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return { allowed: consumeAuthAttempt(ip), requestHeaders };
}

export async function signInAction(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const returnTo = safeReturnTo(String(formData.get("returnTo") ?? "/"));
  const { allowed, requestHeaders } = await checkAttempt();
  if (!allowed) redirect(loginError("尝试次数过多，请十分钟后再试", returnTo));
  try {
    await auth.api.signInEmail({ body: { email, password, rememberMe: true }, headers: requestHeaders });
  } catch {
    redirect(loginError("邮箱或密码不正确", returnTo));
  }
  if (isAdminEmail(email)) redirect("/admin");
  redirect(returnTo);
}

export async function signUpAction(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const name = String(formData.get("name") ?? "").trim().slice(0, 80) || email.split("@")[0];
  const returnTo = safeReturnTo(String(formData.get("returnTo") ?? "/"));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) redirect(loginError("请输入有效邮箱地址", returnTo, "register"));
  if (isAdminEmail(email)) redirect(loginError("该邮箱为系统保留账户", returnTo, "register"));
  if (password.length < 10) redirect(loginError("密码至少需要 10 个字符", returnTo, "register"));
  const { allowed, requestHeaders } = await checkAttempt();
  if (!allowed) redirect(loginError("尝试次数过多，请十分钟后再试", returnTo, "register"));
  try {
    await auth.api.signUpEmail({ body: { email, password, name }, headers: requestHeaders });
  } catch {
    redirect(loginError("注册失败；该邮箱可能已注册", returnTo, "register"));
  }
  redirect(returnTo);
}

export async function adminSignInAction(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!isAdminConfigured()) redirect(adminLoginError("管理员账户尚未配置"));
  if (!isAdminEmail(email)) redirect(adminLoginError("管理员邮箱或密码不正确"));
  const { allowed, requestHeaders } = await checkAttempt();
  if (!allowed) redirect(adminLoginError("尝试次数过多，请十分钟后再试"));
  try {
    await auth.api.signInEmail({ body: { email, password, rememberMe: true }, headers: requestHeaders });
  } catch {
    redirect(adminLoginError("管理员邮箱或密码不正确"));
  }
  redirect("/admin");
}

export async function signOutAction() {
  await auth.api.signOut({ headers: await headers() });
  redirect("/login");
}

export async function adminSignOutAction() {
  await auth.api.signOut({ headers: await headers() });
  redirect("/admin/login");
}
