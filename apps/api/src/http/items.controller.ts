import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createItem, getItem, listItems, purgeItem, restoreItem, trashItem, updateItem } from '../domain/items';
import type { AppContext } from '../tokens';
import { APP_CONTEXT } from './app-context';
import { cookieOf, metaOf, unwrap } from './helpers';
import { createItemSchema, itemIdSchema, itemStateSchema, revisionSchema, updateItemSchema } from './schemas';

@Controller('api/items')
export class ItemsController {
  constructor(@Inject(APP_CONTEXT) private readonly ctx: AppContext) {}

  @Get()
  async list(@Req() req: Request, @Query('state') state?: string) {
    return unwrap(await listItems(this.ctx, cookieOf(req), itemStateSchema.parse(state ?? 'active')));
  }

  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: unknown) {
    const input = createItemSchema.parse(body);
    return unwrap(await createItem(this.ctx, metaOf(req), cookieOf(req), input));
  }

  @Get(':id')
  async read(@Req() req: Request, @Param('id') id: string) {
    return unwrap(await getItem(this.ctx, cookieOf(req), itemIdSchema.parse(id)));
  }

  @Put(':id')
  async update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const input = updateItemSchema.parse(body);
    return unwrap(await updateItem(this.ctx, metaOf(req), cookieOf(req), itemIdSchema.parse(id), input));
  }

  @Post(':id/trash')
  @HttpCode(200)
  async trash(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { expectedRevision } = revisionSchema.parse(body);
    return unwrap(await trashItem(this.ctx, metaOf(req), cookieOf(req), itemIdSchema.parse(id), expectedRevision));
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { expectedRevision } = revisionSchema.parse(body);
    return unwrap(await restoreItem(this.ctx, metaOf(req), cookieOf(req), itemIdSchema.parse(id), expectedRevision));
  }

  @Post(':id/purge')
  @HttpCode(200)
  async purge(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { expectedRevision } = revisionSchema.parse(body);
    return unwrap(await purgeItem(this.ctx, metaOf(req), cookieOf(req), itemIdSchema.parse(id), expectedRevision));
  }
}
