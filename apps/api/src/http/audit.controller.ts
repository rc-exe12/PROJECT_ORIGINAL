import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { recentAudit } from '../domain/audit';
import type { AppContext } from '../tokens';
import { APP_CONTEXT } from './app-context';
import { cookieOf, unwrap } from './helpers';
import { auditQuerySchema } from './schemas';

@Controller('api/audit')
export class AuditController {
  constructor(@Inject(APP_CONTEXT) private readonly ctx: AppContext) {}

  @Get()
  async events(@Req() req: Request, @Query('limit') limit?: string) {
    const { limit: count } = auditQuerySchema.parse({ limit });
    return unwrap(await recentAudit(this.ctx, cookieOf(req), count));
  }
}
