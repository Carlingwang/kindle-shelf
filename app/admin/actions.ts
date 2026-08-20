"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isAdminEmail } from "@/lib/admin-auth";
import { auth, authDatabase, syncConfiguredAdminRoles } from "@/lib/auth";
import { getOwnedManagedBook } from "@/lib/book-service";
import { purgeExpiredBooks, safeBookId } from "@/lib/library";
import { isRetentionEnabled, setBookGrant, setRetentionEnabled } from "@/lib/access-control";
import { requireAdminPageSession } from "@/lib/session";

function adminLocation(message: string, error = false) {
  return `/admin?status=${encodeURIComponent(`${error ? "error:" : ""}${message}`)}`;
}

function regularUser(userId: string) {
  const row = authDatabase.prepare('SELECT id, email FROM "user" WHERE id = ?').get(userId) as {
    id: string;
    email: string;
  } | undefined;
  if (!row || isAdminEmail(row.email)) throw new Error("找不到这个普通用户");
  return row;
}

function libraryOwner(userId: string) {
  const row = authDatabase.prepare('SELECT id, email FROM "user" WHERE id = ?').get(userId) as {
    id: string;
    email: string;
  } | undefined;
  if (!row) throw new Error("找不到书籍上传者");
  return row;
}

export async function createAccountAction(formData: FormData) {
  await requireAdminPageSession();
  syncConfiguredAdminRoles();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim().slice(0, 80) || email.split("@")[0];
  const password = String(formData.get("password") ?? "");
  let location = adminLocation("账号已创建");
  try {
    if (isAdminEmail(email)) throw new Error("不能创建同名管理员账号");
    if (password.length < 10 || password.length > 128) throw new Error("密码需要 10–128 个字符");
    await auth.api.createUser({
      body: { email, name, password, role: "user" },
      headers: await headers(),
    });
  } catch (error) {
    location = adminLocation(error instanceof Error ? error.message : "创建账号失败", true);
  }
  redirect(location);
}

export async function resetPasswordAction(formData: FormData) {
  await requireAdminPageSession();
  syncConfiguredAdminRoles();
  const userId = String(formData.get("userId") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  let location = adminLocation("密码已修改，该用户的旧会话已退出");
  try {
    regularUser(userId);
    if (newPassword.length < 10 || newPassword.length > 128) throw new Error("密码需要 10–128 个字符");
    const requestHeaders = await headers();
    await auth.api.setUserPassword({ body: { userId, newPassword }, headers: requestHeaders });
    await auth.api.revokeUserSessions({ body: { userId }, headers: requestHeaders });
  } catch (error) {
    location = adminLocation(error instanceof Error ? error.message : "修改密码失败", true);
  }
  redirect(location);
}

export async function setRetentionAction(formData: FormData) {
  await requireAdminPageSession();
  const userId = String(formData.get("userId") ?? "");
  const enabled = formData.get("enabled") === "1";
  let location = adminLocation(enabled ? "该用户的书籍已设为长期保留" : "已恢复一小时自动删除，并撤销该用户的全部共享");
  try {
    regularUser(userId);
    setRetentionEnabled(userId, enabled);
    if (!enabled) await purgeExpiredBooks(userId);
  } catch (error) {
    location = adminLocation(error instanceof Error ? error.message : "保留策略修改失败", true);
  }
  redirect(location);
}

export async function setBookVisibilityAction(formData: FormData) {
  await requireAdminPageSession();
  const targetUserId = String(formData.get("targetUserId") ?? "");
  const ownerId = String(formData.get("ownerId") ?? "");
  const visible = formData.get("visible") === "1";
  let location = adminLocation(visible ? "书籍授权已增加" : "书籍授权已撤销");
  try {
    const bookId = safeBookId(String(formData.get("bookId") ?? ""));
    regularUser(targetUserId);
    libraryOwner(ownerId);
    if (!isRetentionEnabled(ownerId)) throw new Error("只有长期保留账户的书籍可以共享");
    const book = await getOwnedManagedBook(ownerId, bookId);
    if (!book) throw new Error("找不到这本书");
    setBookGrant(targetUserId, ownerId, bookId, visible);
  } catch (error) {
    location = adminLocation(error instanceof Error ? error.message : "书籍授权修改失败", true);
  }
  redirect(location);
}
