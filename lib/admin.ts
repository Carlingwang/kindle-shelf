import { authDatabase } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin-auth";
import { getOwnedManagedBooks } from "@/lib/book-service";
import { getLoadStatus } from "@/lib/load-status";
import {
  ensureAccessControlSchema,
  getGrantedUserIds,
  isRetentionEnabled,
} from "@/lib/access-control";

type UserRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: number;
  createdAt: string | number;
};

type SessionRow = { userId: string; count: number };

function isoDate(value: string | number) {
  const date = new Date(typeof value === "number" && value < 10_000_000_000 ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}

export async function getAdminOverview() {
  ensureAccessControlSchema();
  const users = authDatabase.prepare(
    'SELECT id, name, email, emailVerified, createdAt FROM "user" ORDER BY createdAt DESC',
  ).all() as UserRow[];
  const regularUsers = users.filter((user) => !isAdminEmail(user.email));
  const adminUsers = users.filter((user) => isAdminEmail(user.email));
  const activeRows = authDatabase.prepare(
    'SELECT userId, COUNT(*) AS count FROM session WHERE expiresAt > ? GROUP BY userId',
  ).all(Date.now()) as SessionRow[];
  const sessionsByUser = new Map(activeRows.map((row) => [row.userId, Number(row.count)]));

  const userDetails = await Promise.all(regularUsers.map(async (user) => {
    const books = await getOwnedManagedBooks(user.id);
    const totalBytes = books.reduce((sum, book) => sum + Object.values(book.verification ?? {})
      .reduce((formatSum, verification) => formatSum + (verification?.size ?? 0), 0), 0);
    const lastUploadAt = books.reduce<string | null>((latest, book) => (
      !latest || book.createdAt > latest ? book.createdAt : latest
    ), null);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
      createdAt: isoDate(user.createdAt),
      activeSessions: sessionsByUser.get(user.id) ?? 0,
      bookCount: books.length,
      totalBytes,
      lastUploadAt,
      books,
      retentionEnabled: isRetentionEnabled(user.id),
    };
  }));

  const uploads = userDetails.flatMap((user) => user.books.map((book) => ({
    id: book.id,
    ownerId: user.id,
    ownerEmail: user.email,
    title: book.title,
    authors: book.authors,
    createdAt: book.createdAt,
    expiresAt: book.expiresAt,
    totalBytes: Object.values(book.verification ?? {})
      .reduce((sum, verification) => sum + (verification?.size ?? 0), 0),
    retained: user.retentionEnabled,
    visibleTo: getGrantedUserIds(user.id, book.id),
    processing: book.processing,
    isAdminUpload: false,
  }))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const adminUploads = (await Promise.all(adminUsers.map(async (adminUser) => {
    const books = await getOwnedManagedBooks(adminUser.id);
    return books.map((book) => ({
      id: book.id,
      ownerId: adminUser.id,
      ownerEmail: adminUser.email,
      title: book.title,
      authors: book.authors,
      createdAt: book.createdAt,
      expiresAt: book.expiresAt,
      totalBytes: Object.values(book.verification ?? {})
        .reduce((sum, verification) => sum + (verification?.size ?? 0), 0),
      retained: book.retained,
      visibleTo: getGrantedUserIds(adminUser.id, book.id),
      processing: book.processing,
      isAdminUpload: true,
    }));
  }))).flat();
  const allUploads = [...uploads, ...adminUploads]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    generatedAt: new Date().toISOString(),
    load: getLoadStatus(),
    totals: {
      users: userDetails.length,
      activeSessions: userDetails.reduce((sum, user) => sum + user.activeSessions, 0),
      books: allUploads.length,
      bytes: allUploads.reduce((sum, upload) => sum + upload.totalBytes, 0),
    },
    users: userDetails.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
      activeSessions: user.activeSessions,
      bookCount: user.bookCount,
      totalBytes: user.totalBytes,
      lastUploadAt: user.lastUploadAt,
      retentionEnabled: user.retentionEnabled,
    })),
    adminUploads,
    retainedUploads: allUploads.filter((upload) => upload.retained),
    uploads: allUploads.slice(0, 100),
  };
}
