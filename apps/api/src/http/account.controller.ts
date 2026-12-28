import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { accountPayloadSchema } from '@original/vault-crypto';
import { beginMfaEnrollment, changePassword, completeMfaEnrollment, disableMfa, wrappedVaultKey } from '../domain/account';
import type { AppContext } from '../tokens';
import { APP_CONTEXT } from './app-context';
import { cookieOf, metaOf, unwrap } from './helpers';
import { enrollmentCompleteSchema } from './schemas';

@Controller('api/account')
export class AccountController {
  constructor(@Inject(APP_CONTEXT) private readonly ctx: AppContext) {}

  @Get('key')
  async key(@Req() req: Request) {
    return unwrap(await wrappedVaultKey(this.ctx, cookieOf(req)));
  }

  @Post('password')
  @HttpCode(200)
  async password(@Req() req: Request, @Body() body: unknown) {
    const account = accountPayloadSchema.parse(body);
    return unwrap(await changePassword(this.ctx, metaOf(req), cookieOf(req), account));
  }

  @Post('mfa/enroll/begin')
  @HttpCode(200)
  async beginEnrollment(@Req() req: Request) {
    return unwrap(await beginMfaEnrollment(this.ctx, metaOf(req), cookieOf(req)));
  }

  @Post('mfa/enroll/complete')
  @HttpCode(200)
  async completeEnrollment(@Req() req: Request, @Body() body: unknown) {
    const input = enrollmentCompleteSchema.parse(body);
    return unwrap(await completeMfaEnrollment(this.ctx, metaOf(req), cookieOf(req), input));
  }

  @Post('mfa/disable')
  @HttpCode(200)
  async disable(@Req() req: Request) {
    return unwrap(await disableMfa(this.ctx, metaOf(req), cookieOf(req)));
  }
}
