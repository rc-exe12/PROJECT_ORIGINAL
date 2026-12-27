import { DynamicModule, Module } from '@nestjs/common';
import { AccountController } from './http/account.controller';
import { ApiController } from './http/api.controller';
import { APP_CONTEXT } from './http/app-context';
import { AuditController } from './http/audit.controller';
import { ItemsController } from './http/items.controller';
import { RecoveryController } from './http/recovery.controller';
import type { AppContext } from './tokens';

@Module({})
export class AppModule {
  /** The context is supplied at startup, so the same module serves production and tests. */
  static register(ctx: AppContext): DynamicModule {
    return {
      module: AppModule,
      controllers: [ApiController, AccountController, RecoveryController, ItemsController, AuditController],
      providers: [{ provide: APP_CONTEXT, useValue: ctx }],
    };
  }
}
