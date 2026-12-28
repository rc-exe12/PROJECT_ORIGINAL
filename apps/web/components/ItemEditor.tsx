'use client';

import { useState, type FormEvent } from 'react';
import { generatePassword, itemDataSchema, type ItemData } from '@original/vault-crypto';
import { safeLink } from '../lib/vault';
import { Button, Field, Notice, Textarea, TextInput, inputClass } from './ui';

type Category = NonNullable<ItemData['category']>;

const CATEGORIES: Array<{ value: Category; label: string }> = [
  { value: 'login', label: 'Login' },
  { value: 'card', label: 'Card' },
  { value: 'note', label: 'Secure note' },
  { value: 'key', label: 'Key' },
  { value: 'other', label: 'Other' },
];

/** Creates or edits one item. The values are checked against the shared schema before they are encrypted. */
export function ItemEditor({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial: ItemData | null;
  busy: boolean;
  onSave: (data: ItemData) => void;
  onCancel: () => void;
}) {
  const [category, setCategory] = useState<Category>(initial?.category ?? 'login');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [username, setUsername] = useState(initial?.username ?? '');
  const [password, setPassword] = useState(initial?.password ?? '');
  const [url, setUrl] = useState(initial?.url ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [showPassword, setShowPassword] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedUrl = url.trim();
    if (!trimmedTitle) return setProblem('Give the item a title.');
    if (trimmedUrl && !safeLink(trimmedUrl)) return setProblem('The address must start with https:// or http://.');
    const candidate: ItemData = {
      title: trimmedTitle,
      category,
      ...(username ? { username } : {}),
      ...(password ? { password } : {}),
      ...(trimmedUrl ? { url: trimmedUrl } : {}),
      ...(notes ? { notes } : {}),
    };
    const checked = itemDataSchema.safeParse(candidate);
    if (!checked.success) return setProblem(checked.error.issues[0]?.message ?? 'Check the fields and try again.');
    setProblem(null);
    onSave(checked.data);
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      <Field label="Title">
        <TextInput required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Type">
        <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {CATEGORIES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Username">
        <TextInput autoComplete="off" maxLength={500} value={username} onChange={(e) => setUsername(e.target.value)} />
      </Field>
      <Field label="Password">
        <div className="flex gap-2">
          <TextInput
            type={showPassword ? 'text' : 'password'}
            autoComplete="off"
            maxLength={4096}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-w-0 flex-1"
          />
          <Button type="button" tone="quiet" onClick={() => setShowPassword((shown) => !shown)}>
            {showPassword ? 'Hide' : 'Show'}
          </Button>
          <Button type="button" tone="quiet" onClick={() => { setPassword(generatePassword({ length: 24, lower: true, upper: true, digits: true, symbols: true })); setShowPassword(true); }}>
            Generate
          </Button>
        </div>
      </Field>
      <Field label="Address">
        <TextInput type="url" autoComplete="off" maxLength={2048} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
      </Field>
      <Field label="Notes">
        <Textarea maxLength={20000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <div className="flex gap-3">
        <Button type="button" tone="quiet" className="flex-1" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" className="flex-1" busy={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
