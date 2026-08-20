import { authDatabase } from "@/lib/auth";

export type BookGrant = {
  targetUserId: string;
  ownerId: string;
  bookId: string;
};

let schemaReady = false;

function validId(value: string) {
  if (!value || value.length > 256) throw new Error("无效的用户编号");
  return value;
}

export function ensureAccessControlSchema() {
  if (schemaReady) return;
  authDatabase.exec(`
    CREATE TABLE IF NOT EXISTS kindle_user_policy (
      user_id TEXT PRIMARY KEY,
      retention_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS kindle_book_grant (
      target_user_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      book_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (target_user_id, owner_id, book_id),
      FOREIGN KEY (target_user_id) REFERENCES "user"(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_id) REFERENCES "user"(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS kindle_book_grant_book_idx
      ON kindle_book_grant(owner_id, book_id);
  `);
  schemaReady = true;
}

export function isRetentionEnabled(userId: string) {
  ensureAccessControlSchema();
  const row = authDatabase.prepare(
    "SELECT retention_enabled AS enabled FROM kindle_user_policy WHERE user_id = ?",
  ).get(validId(userId)) as { enabled: number } | undefined;
  return Boolean(row?.enabled);
}

export function setRetentionEnabled(userId: string, enabled: boolean) {
  ensureAccessControlSchema();
  const id = validId(userId);
  if (enabled) {
    authDatabase.prepare(`
      INSERT INTO kindle_user_policy (user_id, retention_enabled, updated_at)
      VALUES (?, 1, ?)
      ON CONFLICT(user_id) DO UPDATE SET retention_enabled = 1, updated_at = excluded.updated_at
    `).run(id, Date.now());
  } else {
    const transaction = authDatabase.transaction(() => {
      authDatabase.prepare("DELETE FROM kindle_user_policy WHERE user_id = ?").run(id);
      authDatabase.prepare("DELETE FROM kindle_book_grant WHERE owner_id = ?").run(id);
    });
    transaction();
  }
}

export function setBookGrant(targetUserId: string, ownerId: string, bookId: string, visible: boolean) {
  ensureAccessControlSchema();
  const target = validId(targetUserId);
  const owner = validId(ownerId);
  if (!/^book-[a-f0-9]{12}$/i.test(bookId)) throw new Error("无效的书籍编号");
  if (target === owner) return;
  if (visible) {
    authDatabase.prepare(`
      INSERT INTO kindle_book_grant (target_user_id, owner_id, book_id, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(target_user_id, owner_id, book_id) DO NOTHING
    `).run(target, owner, bookId, Date.now());
  } else {
    authDatabase.prepare(
      "DELETE FROM kindle_book_grant WHERE target_user_id = ? AND owner_id = ? AND book_id = ?",
    ).run(target, owner, bookId);
  }
}

export function replaceBookGrants(ownerId: string, bookId: string, targetUserIds: string[]) {
  ensureAccessControlSchema();
  const owner = validId(ownerId);
  if (!/^book-[a-f0-9]{12}$/i.test(bookId)) throw new Error("无效的书籍编号");
  const targets = [...new Set(targetUserIds.map(validId))].filter((target) => target !== owner);
  if (targets.length > 200) throw new Error("单本书最多授权给 200 个用户");
  const remove = authDatabase.prepare(
    "DELETE FROM kindle_book_grant WHERE owner_id = ? AND book_id = ?",
  );
  const insert = authDatabase.prepare(`
    INSERT INTO kindle_book_grant (target_user_id, owner_id, book_id, created_at)
    VALUES (?, ?, ?, ?)
  `);
  authDatabase.transaction(() => {
    remove.run(owner, bookId);
    const createdAt = Date.now();
    for (const target of targets) insert.run(target, owner, bookId, createdAt);
  })();
}

export function getBookGrantsForViewer(targetUserId: string): BookGrant[] {
  ensureAccessControlSchema();
  return authDatabase.prepare(`
    SELECT target_user_id AS targetUserId, owner_id AS ownerId, book_id AS bookId
    FROM kindle_book_grant WHERE target_user_id = ? ORDER BY created_at DESC
  `).all(validId(targetUserId)) as BookGrant[];
}

export function findBookGrant(targetUserId: string, bookId: string): BookGrant | null {
  ensureAccessControlSchema();
  const row = authDatabase.prepare(`
    SELECT target_user_id AS targetUserId, owner_id AS ownerId, book_id AS bookId
    FROM kindle_book_grant WHERE target_user_id = ? AND book_id = ? LIMIT 1
  `).get(validId(targetUserId), bookId) as BookGrant | undefined;
  return row ?? null;
}

export function getGrantedUserIds(ownerId: string, bookId: string) {
  ensureAccessControlSchema();
  const rows = authDatabase.prepare(`
    SELECT target_user_id AS targetUserId FROM kindle_book_grant
    WHERE owner_id = ? AND book_id = ? ORDER BY created_at
  `).all(validId(ownerId), bookId) as Array<{ targetUserId: string }>;
  return rows.map((row) => row.targetUserId);
}

export function deleteBookGrants(ownerId: string, bookId: string) {
  ensureAccessControlSchema();
  authDatabase.prepare("DELETE FROM kindle_book_grant WHERE owner_id = ? AND book_id = ?")
    .run(validId(ownerId), bookId);
}
