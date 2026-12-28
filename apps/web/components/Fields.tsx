'use client';

import { Field, TextInput } from './ui';

/** The master password and a current authenticator code, asked again before a sensitive change. */
export function ConfirmFields({
  password,
  code,
  onPassword,
  onCode,
}: {
  password: string;
  code: string;
  onPassword: (value: string) => void;
  onCode: (value: string) => void;
}) {
  return (
    <div className="space-y-5">
      <Field label="Master password">
        <TextInput type="password" autoComplete="current-password" required value={password} onChange={(e) => onPassword(e.target.value)} />
      </Field>
      <Field label="Code from your authenticator">
        <TextInput inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => onCode(e.target.value)} />
      </Field>
    </div>
  );
}
