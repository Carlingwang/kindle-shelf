export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ auth, syncConfiguredAdminRoles }, { ensureAccessControlSchema }, { startCleanupScheduler }] = await Promise.all([
    import("@/lib/auth"),
    import("@/lib/access-control"),
    import("@/lib/cleanup"),
  ]);
  const context = await auth.$context;
  await context.runMigrations();
  syncConfiguredAdminRoles();
  ensureAccessControlSchema();
  startCleanupScheduler();
}
