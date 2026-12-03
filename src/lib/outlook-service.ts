import type { User } from '@prisma/client';
import { db } from './db';
import {
  exchangeCode,
  inboxDelta,
  me,
  outlookConfigured,
  refreshAccess,
  seal,
  toIngest,
  unseal,
} from './graph';

/** In-memory access-token cache; refresh tokens live encrypted in the database. */
const cache = new Map<string, { token: string; expires: number }>();

export async function connectOutlook(userId: string, code: string, verifier: string) {
  const t = await exchangeCode(code, verifier);
  if (!t.refresh_token)
    throw new Error('Microsoft did not return offline access. Try connecting again.');
  const profile = await me(t.access_token);
  const email = (profile.mail || profile.userPrincipalName || '').toLowerCase();
  cache.set(userId, { token: t.access_token, expires: Date.now() + (t.expires_in - 120) * 1000 });
  await db.outlookAccount.upsert({
    where: { userId },
    create: {
      userId,
      email,
      displayName: profile.displayName || '',
      refreshToken: seal(t.refresh_token),
    },
    update: {
      email,
      displayName: profile.displayName || '',
      refreshToken: seal(t.refresh_token),
      deltaLink: null,
      lastError: null,
    },
  });
}

export async function accessTokenFor(userId: string) {
  if (!outlookConfigured()) return null;
  const hit = cache.get(userId);
  if (hit && hit.expires > Date.now()) return hit.token;
  const account = await db.outlookAccount.findUnique({ where: { userId } });
  if (!account) return null;
  const t = await refreshAccess(unseal(account.refreshToken));
  cache.set(userId, { token: t.access_token, expires: Date.now() + (t.expires_in - 120) * 1000 });
  if (t.refresh_token)
    await db.outlookAccount.update({
      where: { userId },
      data: { refreshToken: seal(t.refresh_token) },
    });
  return t.access_token;
}

export async function disconnectOutlook(userId: string) {
  cache.delete(userId);
  await db.outlookAccount.deleteMany({ where: { userId } });
}

export type SyncItem = { id: string; subject: string; from: string; result: 'imported' | 'skipped'; categories: string[] };
/**
 * Pull new Inbox mail and run each message through the normal ingest pipeline.
 * `ingest` is passed in to avoid a circular import with service.ts.
 * With `limit`, one call reads at most that many new messages (the client loops and shows
 * progress; one long request would hit the serverless time limit). `done` lists the Graph ids
 * already handled in this round, so skipped (non-conference) mail is not read twice. The delta
 * link only moves forward once the round is complete.
 */
export async function syncOutlook(
  user: User,
  ingest: (input: unknown) => Promise<unknown>,
  opts: { limit?: number; done?: string[] } = {},
): Promise<{ mailbox: string; imported: number; skipped: number; duplicates: number; remaining: number; total: number; items: SyncItem[] }> {
  const account = await db.outlookAccount.findUnique({ where: { userId: user.id } });
  if (!account) throw new Error('Connect Outlook first.');
  try {
    const token = await accessTokenFor(user.id);
    if (!token) throw new Error('Outlook is not configured on this server.');
    const { messages, deltaLink } = await inboxDelta(token, account.deltaLink);
    messages.sort((x, y) => String(x.receivedDateTime || '').localeCompare(String(y.receivedDateTime || '')));
    const done = new Set(opts.done || []);
    const known = new Set(
      (await db.email.findMany({ where: { messageId: { in: messages.map((m) => toIngest(m, '').messageId) } }, select: { messageId: true } })).map((e) => e.messageId),
    );
    const fresh = messages.filter((m) => !known.has(toIngest(m, '').messageId) || done.has(m.id));
    const todo = fresh.filter((m) => !done.has(m.id));
    const batch = opts.limit ? todo.slice(0, opts.limit) : todo;
    let imported = 0,
      skipped = 0;
    const items: SyncItem[] = [];
    for (const m of batch) {
      const input = toIngest(m, account.email || user.email);
      let result: SyncItem['result'] = 'skipped';
      let categories: string[] = [];
      try {
        const saved = (await ingest({ ...input, source: 'outlook', skipUnrelated: true })) as { id?: string } | null;
        if (saved?.id) {
          result = 'imported';
          imported++;
          categories = [...new Set((await db.proposal.findMany({ where: { emailId: saved.id }, select: { extraction: true } })).map((x) => String((x.extraction as { category?: string } | null)?.category || '')).filter(Boolean))];
        } else skipped++;
      } catch {
        skipped++;
      }
      items.push({ id: m.id, subject: input.subject, from: input.sender, result, categories });
    }
    const remaining = todo.length - batch.length;
    await db.outlookAccount.update({
      where: { userId: user.id },
      data: remaining
        ? { lastError: null }
        : { deltaLink, lastSyncAt: new Date(), lastSyncCount: imported, lastError: null },
    });
    return { mailbox: account.email || '', imported, skipped, duplicates: messages.length - fresh.length, remaining, total: fresh.length, items };
  } catch (e) {
    await db.outlookAccount.update({
      where: { userId: user.id },
      data: { lastError: e instanceof Error ? e.message : 'Sync failed', lastSyncAt: new Date() },
    });
    throw e;
  }
}

export async function outlookStatus(userId: string) {
  const account = await db.outlookAccount.findUnique({ where: { userId } });
  return {
    configured: outlookConfigured(),
    connected: Boolean(account),
    email: account?.email || null,
    displayName: account?.displayName || null,
    lastSyncAt: account?.lastSyncAt?.toISOString() || null,
    lastSyncCount: account?.lastSyncCount || 0,
    lastError: account?.lastError || null,
  };
}
