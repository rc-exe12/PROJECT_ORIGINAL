import type { Envelope } from '@original/vault-crypto';
import { ApiError } from '../errors';
import { fail, ok, type Result } from '../result';
import type { ItemRecord } from '../store/types';
import type { AppContext } from '../tokens';
import { audit, currentSession } from './common';
import type { RequestMeta } from './sessions';

export type ItemState = 'active' | 'trash';

/** An item as the browser sees it: its ciphertext envelope and bookkeeping, never any plaintext. */
export interface ItemView {
  readonly id: string;
  readonly revision: number;
  readonly envelope: Envelope;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
}

const view = (item: ItemRecord): ItemView => ({
  id: item.id,
  revision: item.revision,
  envelope: item.envelope,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
  deletedAt: item.deletedAt,
});

const notFound = (): ApiError => new ApiError(404, 'not_found', 'No item has that id.');

/** Two writers who loaded the same revision cannot both succeed: the second is told the current revision. */
const conflict = (item: ItemRecord): ApiError =>
  new ApiError(
    409,
    'revision_conflict',
    'The item changed since you loaded it. Reload it and apply your change again.',
    {},
    { currentRevision: item.revision },
  );

const inTrash = (item: ItemRecord, message: string): ApiError =>
  new ApiError(409, 'item_in_trash', message, {}, { currentRevision: item.revision });

const notInTrash = (item: ItemRecord): ApiError =>
  new ApiError(409, 'item_not_in_trash', 'This item is not in the trash.', {}, { currentRevision: item.revision });

export async function createItem(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  input: { readonly id: string; readonly envelope: Envelope },
): Promise<Result<ItemView>> {
  return ctx.store.transact(async (tx): Promise<Result<ItemView>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    if (await tx.getItem(input.id)) {
      return fail(new ApiError(409, 'item_exists', 'An item with this id already exists.'));
    }
    const item: ItemRecord = {
      id: input.id,
      revision: 1,
      envelope: input.envelope,
      createdAt: nowMs,
      updatedAt: nowMs,
      deletedAt: null,
    };
    await tx.putItem(item);
    await audit(tx, nowMs, meta, 'item.created', 'revision=1');
    return ok(view(item));
  });
}

export async function listItems(
  ctx: AppContext,
  rawSession: string | undefined,
  state: ItemState,
): Promise<Result<{ readonly items: ItemView[] }>> {
  return ctx.store.transact(async (tx): Promise<Result<{ readonly items: ItemView[] }>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    const items = (await tx.listItems())
      .filter((item) => (state === 'trash' ? item.deletedAt !== null : item.deletedAt === null))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(view);
    return ok({ items });
  });
}

export async function getItem(ctx: AppContext, rawSession: string | undefined, id: string): Promise<Result<ItemView>> {
  return ctx.store.transact(async (tx): Promise<Result<ItemView>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    const item = await tx.getItem(id);
    return item ? ok(view(item)) : fail(notFound());
  });
}

export async function updateItem(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  id: string,
  input: { readonly expectedRevision: number; readonly envelope: Envelope },
): Promise<Result<ItemView>> {
  return ctx.store.transact(async (tx): Promise<Result<ItemView>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    const item = await tx.getItem(id);
    if (!item) return fail(notFound());
    if (item.deletedAt !== null) return fail(inTrash(item, 'This item is in the trash. Restore it before editing.'));
    if (item.revision !== input.expectedRevision) {
      await audit(tx, nowMs, meta, 'item.conflict', `expected=${input.expectedRevision} current=${item.revision}`);
      return fail(conflict(item));
    }
    const next: ItemRecord = { ...item, revision: item.revision + 1, envelope: input.envelope, updatedAt: nowMs };
    await tx.putItem(next);
    await audit(tx, nowMs, meta, 'item.updated', `revision=${next.revision}`);
    return ok(view(next));
  });
}

export async function trashItem(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  id: string,
  expectedRevision: number,
): Promise<Result<ItemView>> {
  return ctx.store.transact(async (tx): Promise<Result<ItemView>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    const item = await tx.getItem(id);
    if (!item) return fail(notFound());
    if (item.deletedAt !== null) return fail(inTrash(item, 'This item is already in the trash.'));
    if (item.revision !== expectedRevision) {
      await audit(tx, nowMs, meta, 'item.conflict', `expected=${expectedRevision} current=${item.revision}`);
      return fail(conflict(item));
    }
    const next: ItemRecord = { ...item, revision: item.revision + 1, deletedAt: nowMs, updatedAt: nowMs };
    await tx.putItem(next);
    await audit(tx, nowMs, meta, 'item.trashed', `revision=${next.revision}`);
    return ok(view(next));
  });
}

export async function restoreItem(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  id: string,
  expectedRevision: number,
): Promise<Result<ItemView>> {
  return ctx.store.transact(async (tx): Promise<Result<ItemView>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: false });
    if (!session.ok) return fail(session.error);
    const item = await tx.getItem(id);
    if (!item) return fail(notFound());
    if (item.deletedAt === null) return fail(notInTrash(item));
    if (item.revision !== expectedRevision) {
      await audit(tx, nowMs, meta, 'item.conflict', `expected=${expectedRevision} current=${item.revision}`);
      return fail(conflict(item));
    }
    const next: ItemRecord = { ...item, revision: item.revision + 1, deletedAt: null, updatedAt: nowMs };
    await tx.putItem(next);
    await audit(tx, nowMs, meta, 'item.restored', `revision=${next.revision}`);
    return ok(view(next));
  });
}

/** Permanently removes an item from the trash. Irreversible, so it needs a fresh step-up. */
export async function purgeItem(
  ctx: AppContext,
  meta: RequestMeta,
  rawSession: string | undefined,
  id: string,
  expectedRevision: number,
): Promise<Result<{ readonly purged: true }>> {
  return ctx.store.transact(async (tx): Promise<Result<{ readonly purged: true }>> => {
    const nowMs = ctx.clock.now();
    const session = await currentSession(tx, ctx, nowMs, rawSession, { freshStepUp: true });
    if (!session.ok) return fail(session.error);
    const item = await tx.getItem(id);
    if (!item) return fail(notFound());
    if (item.deletedAt === null) return fail(notInTrash(item));
    if (item.revision !== expectedRevision) {
      await audit(tx, nowMs, meta, 'item.conflict', `expected=${expectedRevision} current=${item.revision}`);
      return fail(conflict(item));
    }
    await tx.deleteItem(id);
    await audit(tx, nowMs, meta, 'item.purged', `revision=${item.revision}`);
    return ok({ purged: true as const });
  });
}
