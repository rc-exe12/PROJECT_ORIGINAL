import { fail, ok, type Result } from '../result';
import type { AppContext } from '../tokens';
import { currentSession } from './common';

/** One audit entry as the owner sees it. Entries are written without passwords, verifiers, codes or item contents. */
export interface AuditView {
  readonly at: number;
  readonly type: string;
  readonly ip: string;
  readonly userAgent: string;
  readonly detail: string | null;
}

/** Recent audit entries, newest first. Read-only, and only for a signed-in session. */
export async function recentAudit(
  ctx: AppContext,
  rawSession: string | undefined,
  limit: number,
): Promise<Result<{ readonly events: AuditView[] }>> {
  return ctx.store.transact(async (tx): Promise<Result<{ readonly events: AuditView[] }>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    const events = (await tx.listAudit(limit)).map((event) => ({
      at: event.at,
      type: event.type,
      ip: event.ip,
      userAgent: event.userAgent,
      detail: event.detail,
    }));
    return ok({ events });
  });
}
