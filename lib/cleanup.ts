import { purgeAllExpiredBooks } from "@/lib/library";

const globalCleanup = globalThis as typeof globalThis & {
  kindleCleanupTimer?: NodeJS.Timeout;
  kindleCleanupRunning?: boolean;
};

async function cleanupOnce() {
  if (globalCleanup.kindleCleanupRunning) return;
  globalCleanup.kindleCleanupRunning = true;
  try {
    const removed = await purgeAllExpiredBooks();
    if (removed) console.info(`[retention] permanently deleted ${removed} expired book(s)`);
  } catch (error) {
    console.error("[retention] cleanup failed", error);
  } finally {
    globalCleanup.kindleCleanupRunning = false;
  }
}

export function startCleanupScheduler() {
  if (globalCleanup.kindleCleanupTimer) return;
  void cleanupOnce();
  globalCleanup.kindleCleanupTimer = setInterval(() => void cleanupOnce(), 60_000);
  globalCleanup.kindleCleanupTimer.unref();
}
