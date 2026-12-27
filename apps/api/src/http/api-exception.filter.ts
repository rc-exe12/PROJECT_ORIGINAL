import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../errors';
import { sendError } from './responses';

const STATUS_CODES: Readonly<Record<number, string>> = {
  400: 'bad_request',
  404: 'not_found',
  405: 'method_not_allowed',
  413: 'payload_too_large',
};

/** Turns every failure into the same JSON shape. Stack traces, raw values and internal messages are never sent. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof ApiError) {
      sendError(res, exception.status, exception.code, exception.message, exception.headers, exception.details);
      return;
    }
    if (exception instanceof ZodError) {
      // Field paths only. The rejected values are never echoed back.
      const fields = exception.issues.map((issue) => issue.path.map(String).join('.') || '(body)');
      res.status(400).json({
        error: { code: 'invalid_request', message: 'The request does not match the expected format.', fields },
      });
      return;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      sendError(res, status, STATUS_CODES[status] ?? 'http_error', 'The request could not be processed.');
      return;
    }
    // Log the error type only, so no message, stack or request value can reach the console.
    console.error(`[api] unhandled ${exception instanceof Error ? exception.name : 'error'}`);
    sendError(res, 500, 'internal_error', 'Something went wrong on the server.');
  }
}
