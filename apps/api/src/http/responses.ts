import type { Response } from 'express';
import type { ErrorDetails } from '../errors';

/**
 * Sends the one error shape every endpoint uses: { error: { code, message } }. Messages never echo input.
 * Extra details, such as the current revision, sit beside the code and message and can never replace them.
 */
export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  headers: Readonly<Record<string, string>> = {},
  details: ErrorDetails = {},
): void {
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.status(status).json({ error: { ...details, code, message } });
}
