const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 10;

type Bucket = { count: number; resetAt: number };

const globalStore = globalThis as typeof globalThis & {
  kindleAuthAttempts?: Map<string, Bucket>;
};

const attempts = globalStore.kindleAuthAttempts ?? new Map<string, Bucket>();
globalStore.kindleAuthAttempts = attempts;

export function consumeAuthAttempt(key: string, now = Date.now()) {
  for (const [storedKey, bucket] of attempts) {
    if (bucket.resetAt <= now) attempts.delete(storedKey);
  }
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
    return true;
  }
  if (current.count >= MAX_ATTEMPTS) return false;
  current.count += 1;
  return true;
}
