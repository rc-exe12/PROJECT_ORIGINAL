import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';

const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember';

export const inputClass =
  'w-full rounded-lg border border-line bg-ink px-3 py-2.5 text-sm text-paper placeholder:text-mist/60 focus:border-ember focus:outline-none';

const tones = {
  primary: 'bg-ember text-ink hover:bg-[#ff7f3f]',
  quiet: 'border border-line bg-graphite text-paper hover:border-mist',
  danger: 'border border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20',
} as const;

export function Button({
  tone = 'primary',
  busy = false,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof tones; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${focusRing} ${tones[tone]} ${className}`}
    >
      {busy ? 'Working…' : children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-paper">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-mist">{hint}</span> : null}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${props.className ?? ''}`} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${inputClass} min-h-28 ${props.className ?? ''}`} />;
}

export function Notice({ tone, children }: { tone: 'info' | 'error' | 'success'; children: ReactNode }) {
  const classes = {
    info: 'border-line bg-graphite text-paper',
    error: 'border-red-500/40 bg-red-500/10 text-red-100',
    success: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm ${classes}`}>
      {children}
    </div>
  );
}
