import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  authenticate,
  beginSetup,
  completeSetup,
  kdfParams,
  login as loginWithPassword,
  logout as endSession,
  logoutEverywhere,
  stepUp as stepUpWithPassword,
  verifyMfa,
  vaultInitialized,
} from '../domain/auth';
import type { RequestMeta } from '../domain/sessions';
import { ApiError } from '../errors';
import type { Result } from '../result';
import type { SessionRecord } from '../store/types';
import type { AppContext } from '../tokens';
import { APP_CONTEXT } from './app-context';
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS, readCookie } from './cookies';
import { loginSchema, mfaSchema, setupBeginSchema, setupCompleteSchema, stepUpSchema } from './schemas';
import { cookieOf, metaOf, sessionView, unwrap } from './helpers';

@Controller('api')
export class ApiController {
  constructor(@Inject(APP_CONTEXT) private readonly ctx: AppContext) {}

  @Get('status')
  async status(): Promise<{ initialized: boolean }> {
    return { initialized: await vaultInitialized(this.ctx) };
  }

  @Get('auth/kdf')
  async kdf() {
    return unwrap(await kdfParams(this.ctx));
  }

  @Post('setup/begin')
  @HttpCode(200)
  async setupBegin(@Req() req: Request, @Body() body: unknown) {
    const input = setupBeginSchema.parse(body);
    return unwrap(await beginSetup(this.ctx, metaOf(req), input));
  }

  @Post('setup/complete')
  @HttpCode(200)
  async setupComplete(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const input = setupCompleteSchema.parse(body);
    const signed = unwrap(await completeSetup(this.ctx, metaOf(req), input));
    res.cookie(SESSION_COOKIE, signed.token, SESSION_COOKIE_OPTIONS);
    return { status: 'signed_in', ...sessionView(signed.session) };
  }

  @Post('auth/login')
  @HttpCode(200)
  async signIn(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { authVerifier } = loginSchema.parse(body);
    const outcome = unwrap(await loginWithPassword(this.ctx, metaOf(req), authVerifier));
    if (outcome.status === 'signed_in') {
      res.cookie(SESSION_COOKIE, outcome.token, SESSION_COOKIE_OPTIONS);
      return { status: 'signed_in', ...sessionView(outcome.session) };
    }
    return { status: 'mfa_required', ticket: outcome.ticket, expiresAt: outcome.expiresAt };
  }

  @Post('auth/mfa')
  @HttpCode(200)
  async mfa(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const input = mfaSchema.parse(body);
    const signed = unwrap(await verifyMfa(this.ctx, metaOf(req), input));
    res.cookie(SESSION_COOKIE, signed.token, SESSION_COOKIE_OPTIONS);
    return { status: 'signed_in', ...sessionView(signed.session) };
  }

  @Post('auth/step-up')
  @HttpCode(200)
  async stepUp(@Req() req: Request, @Body() body: unknown) {
    const input = stepUpSchema.parse(body);
    return unwrap(await stepUpWithPassword(this.ctx, metaOf(req), cookieOf(req), input));
  }

  @Post('auth/logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await endSession(this.ctx, metaOf(req), cookieOf(req));
    res.clearCookie(SESSION_COOKIE, SESSION_COOKIE_OPTIONS);
    return { status: 'signed_out' };
  }

  @Post('auth/logout-all')
  @HttpCode(200)
  async logoutAll(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { revoked } = unwrap(await logoutEverywhere(this.ctx, metaOf(req), cookieOf(req)));
    res.clearCookie(SESSION_COOKIE, SESSION_COOKIE_OPTIONS);
    return { status: 'signed_out', revoked };
  }

  @Get('session')
  async session(@Req() req: Request) {
    const session = await authenticate(this.ctx, cookieOf(req));
    if (!session) throw new ApiError(401, 'not_signed_in', 'Sign in first.');
    return { signedIn: true, ...sessionView(session) };
  }
}
