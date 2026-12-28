'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { decryptItem, encryptItem, type ItemData } from '@original/vault-crypto';
import { ApiFailure, api, describeError, type ItemView } from '../lib/api';
import { deleteForever } from '../lib/account';
import { newItemId, safeLink } from '../lib/vault';
import { Frame } from './Frame';
import { ConfirmFields } from './Fields';
import { ItemEditor } from './ItemEditor';
import { Button, Notice, TextInput } from './ui';

type Tab = 'active' | 'trash';
type Mode = 'view' | 'create' | 'edit';

interface Row {
  readonly view: ItemView;
  /** Null when the item cannot be opened with this vault key. */
  readonly data: ItemData | null;
}

const CATEGORY_LABEL: Record<NonNullable<ItemData['category']>, string> = {
  login: 'Login',
  card: 'Card',
  note: 'Note',
  key: 'Key',
  other: 'Other',
};

/** Active items sort by title. Trashed items show the most recently changed first. */
function sortRows(rows: Row[], tab: Tab): Row[] {
  return [...rows].sort((a, b) =>
    tab === 'trash'
      ? b.view.updatedAt - a.view.updatedAt
      : (a.data?.title ?? '').localeCompare(b.data?.title ?? '', undefined, { sensitivity: 'base' }),
  );
}

/** The unlocked vault: the item list, the item details, the editor, and the account button. */
export function VaultScreen({
  vaultKey,
  onLock,
  onAccount,
  onSessionEnded,
}: {
  vaultKey: CryptoKey;
  onLock: () => void;
  onAccount: () => void;
  onSessionEnded: (message: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('active');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [purging, setPurging] = useState<string | null>(null);
  const [purgePassword, setPurgePassword] = useState('');
  const [purgeCode, setPurgeCode] = useState('');

  const failed = useCallback(
    (err: unknown) => {
      if (err instanceof ApiFailure && err.code === 'not_signed_in') {
        onSessionEnded('Your session ended. Sign in again to open your vault.');
        return;
      }
      setError(describeError(err));
    },
    [onSessionEnded],
  );

  const load = useCallback(
    async (nextTab: Tab) => {
      setLoading(true);
      try {
        const { items } = await api.listItems(nextTab);
        const opened = await Promise.all(
          items.map(async (view): Promise<Row> => {
            try {
              return { view, data: await decryptItem(vaultKey, view.id, view.envelope) };
            } catch {
              return { view, data: null };
            }
          }),
        );
        setRows(sortRows(opened, nextTab));
      } catch (err) {
        failed(err);
      } finally {
        setLoading(false);
      }
    },
    [vaultKey, failed],
  );

  useEffect(() => {
    void load(tab);
  }, [tab, load]);

  const selected = rows.find((row) => row.view.id === selectedId) ?? null;
  const search = query.trim().toLowerCase();
  const visible = rows.filter((row) => !search || (row.data?.title ?? '').toLowerCase().includes(search));

  function choose(id: string | null) {
    setSelectedId(id);
    setMode('view');
    setReveal(false);
    setError(null);
    setNotice(null);
    setPurging(null);
    setPurgePassword('');
    setPurgeCode('');
  }

  function switchTab(next: Tab) {
    setTab(next);
    choose(null);
  }

  async function save(data: ItemData) {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'create') {
        const id = newItemId();
        const created = await api.createItem(id, await encryptItem(vaultKey, id, data));
        setSelectedId(created.id);
      } else if (selected) {
        await api.updateItem(selected.view.id, selected.view.revision, await encryptItem(vaultKey, selected.view.id, data));
      }
      setMode('view');
      await load(tab);
    } catch (err) {
      if (err instanceof ApiFailure && err.status === 409) {
        setMode('view');
        setError('This item was changed somewhere else. It has been reloaded. Check it, then try again.');
        await load(tab);
      } else {
        failed(err);
      }
    } finally {
      setBusy(false);
    }
  }

  async function move(row: Row, action: 'trash' | 'restore') {
    setBusy(true);
    setError(null);
    try {
      if (action === 'trash') await api.trashItem(row.view.id, row.view.revision);
      else await api.restoreItem(row.view.id, row.view.revision);
      choose(null);
      await load(tab);
    } catch (err) {
      if (err instanceof ApiFailure && err.status === 409) {
        setError('This item changed somewhere else. It has been reloaded.');
        await load(tab);
      } else {
        failed(err);
      }
    } finally {
      setBusy(false);
    }
  }

  /** Deleting for good needs the master password and a current code, asked again here. */
  async function purge(row: Row) {
    setBusy(true);
    setError(null);
    try {
      await deleteForever(api, purgePassword, purgeCode, row.view.id, row.view.revision);
      choose(null);
      await load(tab);
    } catch (err) {
      if (err instanceof ApiFailure && err.status === 409) {
        choose(null);
        setError('This item changed somewhere else. It has been reloaded.');
        await load(tab);
      } else if (err instanceof ApiFailure && err.code === 'not_signed_in') {
        failed(err);
      } else {
        setError(describeError(err));
        setPurgeCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  function copy(text: string, what: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setNotice(`${what} copied. ORIGINAL tries to clear the clipboard after 30 seconds.`);
        window.setTimeout(() => {
          navigator.clipboard
            .readText()
            .then((now) => {
              if (now === text) void navigator.clipboard.writeText('');
            })
            .catch(() => undefined);
        }, 30_000);
      })
      .catch(() => setError('The clipboard is not available here.'));
  }

  async function lock() {
    await api.logout().catch(() => undefined);
    onLock();
  }

  return (
    <Frame
      title="Your vault"
      width="wide"
      action={
        <div className="flex gap-2">
          <Button tone="quiet" onClick={onAccount}>
            Account
          </Button>
          <Button tone="quiet" onClick={() => void lock()}>
            Lock
          </Button>
        </div>
      }
    >
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <section aria-label="Items" className="min-w-0 space-y-4">
          <div role="tablist" className="flex gap-2">
            <TabButton active={tab === 'active'} onClick={() => switchTab('active')}>
              Items
            </TabButton>
            <TabButton active={tab === 'trash'} onClick={() => switchTab('trash')}>
              Trash
            </TabButton>
          </div>
          <TextInput type="search" placeholder="Search titles" aria-label="Search titles" value={query} onChange={(e) => setQuery(e.target.value)} />
          {tab === 'active' ? (
            <Button
              className="w-full"
              onClick={() => {
                choose(null);
                setMode('create');
              }}
            >
              New item
            </Button>
          ) : null}
          <ul className="max-h-[55dvh] space-y-1 overflow-y-auto pr-1">
            {visible.map((row) => (
              <li key={row.view.id}>
                <button
                  type="button"
                  onClick={() => choose(row.view.id)}
                  aria-current={selectedId === row.view.id ? 'true' : undefined}
                  className={`w-full rounded-lg px-3 py-2.5 text-left text-sm transition ${
                    selectedId === row.view.id ? 'bg-graphite text-paper' : 'text-paper/90 hover:bg-graphite/60'
                  }`}
                >
                  <span className="block truncate font-medium">{row.data?.title ?? 'Unreadable item'}</span>
                  {row.data ? <span className="block text-xs text-mist">{CATEGORY_LABEL[row.data.category ?? 'other']}</span> : null}
                </button>
              </li>
            ))}
          </ul>
          {loading ? <p className="text-sm text-mist">Loading…</p> : null}
          {!loading && visible.length === 0 ? (
            <p className="text-sm text-mist">
              {rows.length === 0
                ? tab === 'active'
                  ? 'No items yet. Add your first one.'
                  : 'The trash is empty.'
                : 'No items match that search.'}
            </p>
          ) : null}
        </section>

        <section aria-label="Item details" className="min-w-0 space-y-4">
          {error ? <Notice tone="error">{error}</Notice> : null}
          {notice ? <Notice tone="success">{notice}</Notice> : null}
          {mode === 'create' ? (
            <ItemEditor initial={null} busy={busy} onSave={save} onCancel={() => choose(null)} />
          ) : selected && mode === 'edit' ? (
            <ItemEditor initial={selected.data} busy={busy} onSave={save} onCancel={() => setMode('view')} />
          ) : selected && purging === selected.view.id ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void purge(selected);
              }}
              className="space-y-5"
            >
              <Notice tone="error">
                This deletes the item for good, and it cannot be undone. Confirm with your master password and a code from
                your authenticator.
              </Notice>
              <ConfirmFields password={purgePassword} code={purgeCode} onPassword={setPurgePassword} onCode={setPurgeCode} />
              <div className="flex gap-3">
                <Button
                  type="button"
                  tone="quiet"
                  className="flex-1"
                  onClick={() => {
                    setPurging(null);
                    setPurgePassword('');
                    setPurgeCode('');
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" tone="danger" className="flex-1" busy={busy}>
                  Delete for good
                </Button>
              </div>
            </form>
          ) : selected ? (
            <ItemDetail
              row={selected}
              tab={tab}
              busy={busy}
              reveal={reveal}
              onToggleReveal={() => setReveal((shown) => !shown)}
              onCopy={copy}
              onEdit={() => setMode('edit')}
              onMove={(action) => void move(selected, action)}
              onStartPurge={() => {
                setPurging(selected.view.id);
                setError(null);
              }}
            />
          ) : (
            <p className="text-sm text-mist">Choose an item to see its details.</p>
          )}
        </section>
      </div>
    </Frame>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
        active ? 'bg-ember text-ink' : 'border border-line text-mist hover:text-paper'
      }`}
    >
      {children}
    </button>
  );
}

function ItemDetail({
  row,
  tab,
  busy,
  reveal,
  onToggleReveal,
  onCopy,
  onEdit,
  onMove,
  onStartPurge,
}: {
  row: Row;
  tab: Tab;
  busy: boolean;
  reveal: boolean;
  onToggleReveal: () => void;
  onCopy: (text: string, what: string) => void;
  onEdit: () => void;
  onMove: (action: 'trash' | 'restore') => void;
  onStartPurge: () => void;
}) {
  const data = row.data;
  if (!data) {
    return <Notice tone="error">This item cannot be opened with this vault. Its contents may be damaged.</Notice>;
  }
  const link = data.url ? safeLink(data.url) : null;
  return (
    <article className="space-y-6">
      <header>
        <p className="text-xs uppercase tracking-wider text-mist">{CATEGORY_LABEL[data.category ?? 'other']}</p>
        <h2 className="mt-1 break-words text-lg font-semibold">{data.title}</h2>
        {tab === 'trash' ? <p className="mt-1 text-xs text-mist">In the trash</p> : null}
      </header>

      <dl className="space-y-4 text-sm">
        {data.username ? (
          <Line label="Username" action={<CopyButton onClick={() => onCopy(data.username ?? '', 'Username')} />}>
            <span className="break-all">{data.username}</span>
          </Line>
        ) : null}
        {data.password ? (
          <Line
            label="Password"
            action={
              <div className="flex gap-2">
                <Button tone="quiet" className="px-3 py-1.5" onClick={onToggleReveal}>
                  {reveal ? 'Hide' : 'Show'}
                </Button>
                <CopyButton onClick={() => onCopy(data.password ?? '', 'Password')} />
              </div>
            }
          >
            <span className="break-all font-mono">{reveal ? data.password : '••••••••••••'}</span>
          </Line>
        ) : null}
        {data.url ? (
          <Line label="Address">
            {link ? (
              <a href={link} target="_blank" rel="noopener noreferrer" className="break-all text-ember underline underline-offset-4">
                {data.url}
              </a>
            ) : (
              <span className="break-all">{data.url}</span>
            )}
          </Line>
        ) : null}
        {data.notes ? (
          <Line label="Notes">
            <span className="whitespace-pre-wrap break-words">{data.notes}</span>
          </Line>
        ) : null}
      </dl>

      <div className="flex flex-wrap gap-3">
        {tab === 'active' ? (
          <>
            <Button tone="quiet" onClick={onEdit} disabled={busy}>
              Edit
            </Button>
            <Button tone="danger" onClick={() => onMove('trash')} busy={busy}>
              Move to trash
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => onMove('restore')} busy={busy}>
              Restore
            </Button>
            <Button tone="danger" onClick={onStartPurge} disabled={busy}>
              Delete for good
            </Button>
          </>
        )}
      </div>
    </article>
  );
}

function Line({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-start">
      <dt className="text-mist">{label}</dt>
      <dd className="flex min-w-0 items-start justify-between gap-3">
        <span className="min-w-0 flex-1">{children}</span>
        {action}
      </dd>
    </div>
  );
}

function CopyButton({ onClick }: { onClick: () => void }) {
  return (
    <Button tone="quiet" className="px-3 py-1.5" onClick={onClick}>
      Copy
    </Button>
  );
}
