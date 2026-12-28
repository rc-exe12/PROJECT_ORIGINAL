import type { AccountPayload, Envelope, KdfParams } from '@original/vault-crypto';

/** The error shape every API endpoint uses: { error: { code, message } }. */
interface ErrorBody {
  readonly error?: { readonly code?: string; readonly message?: string; readonly currentRevision?: number };
}

/** A request the API refused. Its message is written for the person to read. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly currentRevision?: number,
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

/** Times are epoch milliseconds. */
export interface SessionView {
  readonly idleExpiresAt: number;
  readonly absoluteExpiresAt: number;
  readonly stepUpUntil: number | null;
}

export interface SignedIn extends SessionView {
  readonly status: 'signed_in';
}

export interface MfaRequired {
  readonly status: 'mfa_required';
  readonly ticket: string;
  readonly expiresAt: number;
}

export interface SetupEnrollment {
  readonly enrollmentId: string;
  /** The authenticator secret in base32. It is shown on the setup screen so the person can add it to an app. */
  readonly secret: string;
}

export interface ItemView {
  readonly id: string;
  readonly revision: number;
  readonly envelope: Envelope;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Talks to the ORIGINAL API. Requests are JSON, and the browser sends the session cookie by itself. */
export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  status(): Promise<{ initialized: boolean }> {
    return this.request('GET', '/api/status');
  }

  kdf(): Promise<KdfParams> {
    return this.request('GET', '/api/auth/kdf');
  }

  setupBegin(setupCode: string, account: AccountPayload): Promise<SetupEnrollment> {
    return this.request('POST', '/api/setup/begin', { setupCode, account });
  }

  setupComplete(enrollmentId: string, code: string): Promise<SignedIn> {
    return this.request('POST', '/api/setup/complete', { enrollmentId, code });
  }

  login(authVerifier: string): Promise<SignedIn | MfaRequired> {
    return this.request('POST', '/api/auth/login', { authVerifier });
  }

  mfa(ticket: string, code: string): Promise<SignedIn> {
    return this.request('POST', '/api/auth/mfa', { ticket, code });
  }

  wrappedKey(): Promise<{ wrappedVaultKey: Envelope }> {
    return this.request('GET', '/api/account/key');
  }

  logout(): Promise<{ status: 'signed_out' }> {
    return this.request('POST', '/api/auth/logout');
  }

  listItems(state: 'active' | 'trash'): Promise<{ items: ItemView[] }> {
    return this.request('GET', `/api/items?state=${state}`);
  }

  createItem(id: string, envelope: Envelope): Promise<ItemView> {
    return this.request('POST', '/api/items', { id, envelope });
  }

  updateItem(id: string, expectedRevision: number, envelope: Envelope): Promise<ItemView> {
    return this.request('PUT', `/api/items/${encodeURIComponent(id)}`, { expectedRevision, envelope });
  }

  trashItem(id: string, expectedRevision: number): Promise<ItemView> {
    return this.request('POST', `/api/items/${encodeURIComponent(id)}/trash`, { expectedRevision });
  }

  restoreItem(id: string, expectedRevision: number): Promise<ItemView> {
    return this.request('POST', `/api/items/${encodeURIComponent(id)}/restore`, { expectedRevision });
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const init: RequestInit = { method };
    if (body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ApiFailure(res.status, 'bad_response', 'The server sent an answer this app cannot read.');
      }
    }
    if (!res.ok) {
      const error = (parsed as ErrorBody | null)?.error;
      throw new ApiFailure(
        res.status,
        error?.code ?? 'request_failed',
        error?.message ?? `The server answered with status ${res.status}.`,
        error?.currentRevision,
      );
    }
    return parsed as T;
  }
}

/** The API as this page reaches it: the same origin, which is the only origin that may change data. */
export const api = new ApiClient('', (input, init) => fetch(input, init));

/** A sentence the person can read, whatever went wrong. */
export function describeError(err: unknown): string {
  if (err instanceof ApiFailure) return err.message;
  return 'Something went wrong. Check that ORIGINAL is running, then try again.';
}
