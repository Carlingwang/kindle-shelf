import { auth, AuthSession } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export function safeReturnTo(value: string | null | undefined) {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/";
  try {
    const url = new URL(value, "https://kindle.local");
    if (url.origin !== "https://kindle.local" || url.pathname.startsWith("/api/auth")) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

export async function getPageSession(): Promise<AuthSession | null> {
  return auth.api.getSession({ headers: await headers() });
}

export async function requirePageSession(returnTo = "/"): Promise<AuthSession> {
  const session = await getPageSession();
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`);
  return session;
}

export async function requireAdminPageSession(): Promise<AuthSession> {
  const session = await getPageSession();
  if (!session || !isAdminEmail(session.user.email)) redirect("/admin/login");
  return session;
}

export async function getRequestSession(request: Request): Promise<AuthSession | null> {
  return auth.api.getSession({ headers: request.headers });
}
