import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { beginRecovery, completeRecovery, recoveryWrappedKey } from '../domain/recovery';
import type { AppContext } from '../tokens';
import { APP_CONTEXT } from './app-context';
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from './cookies';
import { metaOf, sessionView, unwrap } from './helpers';
import { enrollmentCompleteSchema, recoveryBeginSchema, recoveryProofSchema } from './schemas';

@Controller('api/recovery')
export class RecoveryController {
  constructor(@Inject(APP_CONTEXT) private readonly ctx: AppContext) {}

  @Post('wrapped-key')
  @HttpCode(200)
  async wrappedKey(@Req() req: Request, @Body() body: unknown) {
    const { recoveryProof } = recoveryProofSchema.parse(body);
    return unwrap(await recoveryWrappedKey(this.ctx, metaOf(req), recoveryProof));
  }

  @Post('begin')
  @HttpCode(200)
  async begin(@Req() req: Request, @Body() body: unknown) {
    const input = recoveryBeginSchema.parse(body);
    return unwrap(await beginRecovery(this.ctx, metaOf(req), input));
  }

  @Post('complete')
  @HttpCode(200)
  async complete(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const input = enrollmentCompleteSchema.parse(body);
    const signed = unwrap(await completeRecovery(this.ctx, metaOf(req), input));
    res.cookie(SESSION_COOKIE, signed.token, SESSION_COOKIE_OPTIONS);
    return { status: 'signed_in', ...sessionView(signed.session) };
  }
}
