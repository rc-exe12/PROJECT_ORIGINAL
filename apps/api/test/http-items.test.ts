import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptItem, encryptItem, importVaultKey, type Envelope, type ItemData } from '@original/vault-crypto';
import { codeAt, get, post, put, setUpOverHttp, startHttp, type HttpHarness, type Owner } from './http-helpers';

const CANARY = 'ORIGINAL-CANARY-7f3a9c2e-do-not-leak';

let h: HttpHarness;

beforeEach(async () => {
  h = await startHttp();
});

afterEach(async () => {
  await h.app.close();
});

const newId = (): string => randomBytes(16).toString('base64url');

/** Encrypts as the browser does: with the vault key, bound to the item id. */
async function seal(owner: Owner, id: string, data: ItemData): Promise<Envelope> {
  return encryptItem(await importVaultKey(owner.vaultKey), id, data);
}

async function openItem(owner: Owner, id: string, envelope: Envelope): Promise<ItemData> {
  return decryptItem(await importVaultKey(owner.vaultKey), id, envelope);
}

/** Password and a current authenticator code, sent as a step-up. */
async function stepUp(owner: Owner): Promise<void> {
  h.clock.advance(30_000);
  const r = await post(
    h,
    '/api/auth/step-up',
    { authVerifier: owner.account.authVerifier, code: codeAt(h.clock, owner.secret) },
    { cookie: owner.cookie },
  );
  if (r.status !== 200) throw new Error(`step-up returned ${r.status}`);
}

/** Creates a note through the API and returns its id and revision. */
async function createNote(owner: Owner, title: string): Promise<{ id: string; revision: number }> {
  const id = newId();
  const res = await post(
    h,
    '/api/items',
    { id, envelope: await seal(owner, id, { title, category: 'note' }) },
    { cookie: owner.cookie },
  );
  if (res.status !== 201) throw new Error(`create returned ${res.status}`);
  return { id, revision: res.body.revision };
}

async function listed(owner: Owner, state: 'active' | 'trash'): Promise<string[]> {
  const res = await get(h, `/api/items?state=${state}`, { cookie: owner.cookie });
  return res.body.items.map((item: { id: string }) => item.id);
}

/** True when the text contains the value in plain, base64, base64url or hex form. */
function containsAnyForm(text: string, plain: string): boolean {
  const bytes = Buffer.from(plain);
  return [plain, bytes.toString('base64'), bytes.toString('base64url'), bytes.toString('hex')].some((form) =>
    text.includes(form),
  );
}

describe('items: create and read', () => {
  it('stores an encrypted item and returns it unchanged', async () => {
    const owner = await setUpOverHttp(h);
    const id = newId();
    const envelope = await seal(owner, id, { title: 'Bank', category: 'login', password: 'correct-horse-9' });

    const created = await post(h, '/api/items', { id, envelope }, { cookie: owner.cookie });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ id, revision: 1, deletedAt: null });

    const read = await get(h, `/api/items/${id}`, { cookie: owner.cookie });
    expect(read.status).toBe(200);
    expect(read.body.envelope).toEqual(envelope);
    expect(await openItem(owner, id, read.body.envelope)).toMatchObject({ title: 'Bank', password: 'correct-horse-9' });
  });

  it('refuses item routes without a session', async () => {
    const owner = await setUpOverHttp(h);
    const id = newId();
    const envelope = await seal(owner, id, { title: 'Anonymous' });
    expect((await post(h, '/api/items', { id, envelope })).status).toBe(401);
    expect((await get(h, '/api/items')).status).toBe(401);
    expect((await put(h, `/api/items/${id}`, { expectedRevision: 1, envelope })).status).toBe(401);
  });

  it('refuses a duplicate id', async () => {
    const owner = await setUpOverHttp(h);
    const { id } = await createNote(owner, 'First');
    const again = await post(
      h,
      '/api/items',
      { id, envelope: await seal(owner, id, { title: 'Second' }) },
      { cookie: owner.cookie },
    );
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('item_exists');
  });

  it('rejects a malformed id or envelope with a stable code', async () => {
    const owner = await setUpOverHttp(h);
    const res = await post(
      h,
      '/api/items',
      { id: 'short', envelope: { v: 1, alg: 'A256GCM', iv: 'x', ct: 'y' } },
      { cookie: owner.cookie },
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_request');
  });

  it('reports unknown items as not found', async () => {
    const owner = await setUpOverHttp(h);
    const res = await get(h, `/api/items/${newId()}`, { cookie: owner.cookie });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});

describe('items: revisions', () => {
  it('saves an edit made on the current revision and bumps the revision', async () => {
    const owner = await setUpOverHttp(h);
    const { id, revision } = await createNote(owner, 'Draft');
    const res = await put(
      h,
      `/api/items/${id}`,
      { expectedRevision: revision, envelope: await seal(owner, id, { title: 'Final' }) },
      { cookie: owner.cookie },
    );
    expect(res.status).toBe(200);
    expect(res.body.revision).toBe(2);
    expect((await openItem(owner, id, res.body.envelope)).title).toBe('Final');
  });

  it('refuses an edit based on an older revision, so two editors cannot silently overwrite each other', async () => {
    const owner = await setUpOverHttp(h);
    const { id, revision } = await createNote(owner, 'Shared');
    const first = await put(
      h,
      `/api/items/${id}`,
      { expectedRevision: revision, envelope: await seal(owner, id, { title: 'First editor' }) },
      { cookie: owner.cookie },
    );
    expect(first.status).toBe(200);

    const late = await put(
      h,
      `/api/items/${id}`,
      { expectedRevision: revision, envelope: await seal(owner, id, { title: 'Second editor' }) },
      { cookie: owner.cookie },
    );
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('revision_conflict');
    expect(late.body.error.currentRevision).toBe(2);

    const stored = await get(h, `/api/items/${id}`, { cookie: owner.cookie });
    expect((await openItem(owner, id, stored.body.envelope)).title).toBe('First editor');
  });

  it('lets exactly one of two simultaneous saves win', async () => {
    const owner = await setUpOverHttp(h);
    const { id, revision } = await createNote(owner, 'Race');
    const envelopeA = await seal(owner, id, { title: 'A' });
    const envelopeB = await seal(owner, id, { title: 'B' });
    // Listen once up front, so the two requests share one server instead of both starting it.
    const server = h.app.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const [a, b] = await Promise.all([
      put(h, `/api/items/${id}`, { expectedRevision: revision, envelope: envelopeA }, { cookie: owner.cookie }),
      put(h, `/api/items/${id}`, { expectedRevision: revision, envelope: envelopeB }, { cookie: owner.cookie }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
});

describe('items: trash and restore', () => {
  it('moves an item to the trash and back, bumping the revision each time', async () => {
    const owner = await setUpOverHttp(h);
    const { id, revision } = await createNote(owner, 'Temporary');

    const trashed = await post(h, `/api/items/${id}/trash`, { expectedRevision: revision }, { cookie: owner.cookie });
    expect(trashed.status).toBe(200);
    expect(trashed.body.revision).toBe(2);
    expect(trashed.body.deletedAt).toEqual(expect.any(Number));
    expect(await listed(owner, 'active')).not.toContain(id);
    expect(await listed(owner, 'trash')).toContain(id);

    const restored = await post(h, `/api/items/${id}/restore`, { expectedRevision: 2 }, { cookie: owner.cookie });
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ revision: 3, deletedAt: null });
    expect(await listed(owner, 'active')).toContain(id);
    expect(await listed(owner, 'trash')).not.toContain(id);
  });

  it('refuses an edit to an item that is in the trash', async () => {
    const owner = await setUpOverHttp(h);
    const { id, revision } = await createNote(owner, 'Trashed');
    await post(h, `/api/items/${id}/trash`, { expectedRevision: revision }, { cookie: owner.cookie });
    const edit = await put(
      h,
      `/api/items/${id}`,
      { expectedRevision: revision + 1, envelope: await seal(owner, id, { title: 'Edited' }) },
      { cookie: owner.cookie },
    );
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('item_in_trash');
  });

  it('refuses to purge an item that is not in the trash', async () => {
    const owner = await setUpOverHttp(h);
    const { id, revision } = await createNote(owner, 'Keep');
    await stepUp(owner);
    const res = await post(h, `/api/items/${id}/purge`, { expectedRevision: revision }, { cookie: owner.cookie });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('item_not_in_trash');
  });

  it('purges a trashed item only after a fresh step-up', async () => {
    const owner = await setUpOverHttp(h);
    const { id, revision } = await createNote(owner, 'Gone');
    const trashed = await post(h, `/api/items/${id}/trash`, { expectedRevision: revision }, { cookie: owner.cookie });

    const without = await post(
      h,
      `/api/items/${id}/purge`,
      { expectedRevision: trashed.body.revision },
      { cookie: owner.cookie },
    );
    expect(without.status).toBe(403);
    expect(without.body.error.code).toBe('step_up_required');

    await stepUp(owner);
    const purged = await post(
      h,
      `/api/items/${id}/purge`,
      { expectedRevision: trashed.body.revision },
      { cookie: owner.cookie },
    );
    expect(purged.status).toBe(200);
    expect(purged.body).toEqual({ purged: true });
    expect((await get(h, `/api/items/${id}`, { cookie: owner.cookie })).status).toBe(404);
  });
});

describe('audit view', () => {
  it('shows recent events newest first, and needs a session', async () => {
    const owner = await setUpOverHttp(h);
    await createNote(owner, 'Logged');
    expect((await get(h, '/api/audit')).status).toBe(401);

    const res = await get(h, '/api/audit?limit=20', { cookie: owner.cookie });
    expect(res.status).toBe(200);
    const types: string[] = res.body.events.map((event: { type: string }) => event.type);
    expect(types[0]).toBe('item.created');
    expect(types).toContain('setup.completed');
    const times: number[] = res.body.events.map((event: { at: number }) => event.at);
    expect([...times].sort((x, y) => y - x)).toEqual(times);
  });

  it('refuses an out-of-range limit', async () => {
    const owner = await setUpOverHttp(h);
    expect((await get(h, '/api/audit?limit=500', { cookie: owner.cookie })).status).toBe(400);
    expect((await get(h, '/api/audit?limit=0', { cookie: owner.cookie })).status).toBe(400);
  });
});

describe('zero knowledge', () => {
  it('never lets the plaintext reach a response, a stored row or a log', async () => {
    const owner = await setUpOverHttp(h);

    const logged: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      }),
    );

    try {
      const data: ItemData = { title: CANARY, category: 'login', username: CANARY, password: CANARY, notes: CANARY };
      const id = newId();
      const created = await post(h, '/api/items', { id, envelope: await seal(owner, id, data) }, { cookie: owner.cookie });
      const updated = await put(
        h,
        `/api/items/${id}`,
        { expectedRevision: 1, envelope: await seal(owner, id, { ...data, title: `${CANARY} v2` }) },
        { cookie: owner.cookie },
      );
      const read = await get(h, `/api/items/${id}`, { cookie: owner.cookie });
      const all = await get(h, '/api/items', { cookie: owner.cookie });
      const audit = await get(h, '/api/audit', { cookie: owner.cookie });
      const conflict = await put(
        h,
        `/api/items/${id}`,
        { expectedRevision: 1, envelope: await seal(owner, id, data) },
        { cookie: owner.cookie },
      );
      const rejected = await post(
        h,
        '/api/items',
        { id: 'bad', envelope: await seal(owner, id, data), note: CANARY },
        { cookie: owner.cookie },
      );

      expect(created.status).toBe(201);
      expect(updated.status).toBe(200);
      expect(conflict.status).toBe(409);
      expect(rejected.status).toBe(400);

      // Make sure the capture is real, so the absence checks below cannot pass vacuously.
      expect(created.text).toContain('"revision":1');
      expect(read.text).toContain(read.body.envelope.ct);

      // The owner's browser still reads the plaintext, so the canary really exists on the client side.
      expect((await openItem(owner, id, read.body.envelope)).password).toBe(CANARY);

      const stored = await h.ctx.store.transact(async (tx) =>
        JSON.stringify({
          items: await tx.listItems(),
          audit: await tx.listAudit(1000),
          sessions: await tx.listSessions(),
          owner: await tx.getOwner(),
        }),
      );

      const surfaces = [created, updated, read, all, audit, conflict, rejected].map((r) => r.text);
      const leaks = [...surfaces, stored, ...logged].filter((text) => containsAnyForm(text, CANARY));
      expect(leaks.length).toBe(0);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
