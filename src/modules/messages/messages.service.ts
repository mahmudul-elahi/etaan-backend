import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { oneAtATime } from '../../core/database/one-at-a-time.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { line, multiline, version } from '../../core/store-api/fields.js';
import { newId } from '../../core/store-api/new-id.js';
import { notFound, versionConflict } from '../../core/store-api/store-error.js';
import type { MessageTemplate, Prisma } from '../../generated/prisma/client.js';
import { freeCopyName, ItemKinds } from '../items/item-kinds.js';
import {
  AuditService,
  changedFields,
  type Actor,
} from '../staff/audit.service.js';
import { nameTaken, sameName } from '../staff/roles.service.js';

type Tx = Prisma.TransactionClient;

const MAX_NAME = 40;
/** What the console fills in. */
const PLACEHOLDERS = new Set([
  '{name}',
  '{number}',
  '{total}',
  '{toPay}',
  '{courier}',
  '{tracking}',
]);

const fields = {
  name: line(1, MAX_NAME),
  text: multiline(1, 600).refine((text) =>
    (text.match(/\{[^{}]*\}/g) ?? []).every((part) => PLACEHOLDERS.has(part)),
  ),
};
export const messageCreateSchema = z.object(fields);
export const messageUpdateSchema = z.object({ ...fields, version });
export type MessageCreate = z.output<typeof messageCreateSchema>;
export type MessageUpdate = z.output<typeof messageUpdateSchema>;

const asEntity = ({ id, name }: MessageTemplate) => ({
  type: 'message',
  id,
  label: name,
});
const toAnswer = ({ id, name, text, version: v }: MessageTemplate) => ({
  id,
  name,
  text,
  version: v,
});

/** Texts staff send by WhatsApp themselves. Nothing here sends anything. */
@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    kinds: ItemKinds,
  ) {
    kinds.register<MessageTemplate>({
      kind: 'messages',
      area: 'settings',
      entityType: 'message',
      table: (tx) => tx.messageTemplate,
      nameOf: ({ name }) => name,
      copy: async (tx, { name, text }) =>
        tx.messageTemplate.create({
          data: {
            id: newId('msg'),
            name: await freeCopyName(name, MAX_NAME, (free) =>
              isTaken(tx, free),
            ),
            text,
          },
        }),
      assertRestorable: async (tx, { name }) => {
        if (await isTaken(tx, name)) throw nameTaken('message');
      },
    });
  }

  async list() {
    const messages = await this.prisma.messageTemplate.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
    });
    return { items: messages.map(toAnswer) };
  }

  create(input: MessageCreate, actor: Actor) {
    return this.inTurn(async (tx) => {
      if (await isTaken(tx, input.name)) throw nameTaken('message');
      const message = await tx.messageTemplate.create({
        data: { id: newId('msg'), ...input },
      });
      await this.audit.write(tx, actor, {
        action: 'created',
        entity: asEntity(message),
      });
      return toAnswer(message);
    });
  }

  update(id: string, { version: seen, ...input }: MessageUpdate, actor: Actor) {
    return this.inTurn(async (tx) => {
      const before = await tx.messageTemplate.findFirst({
        where: { id, deletedAt: null },
      });
      if (!before) throw notFound('This message does not exist.');
      if (before.version !== seen) throw versionConflict('message');
      if (await isTaken(tx, input.name, id)) throw nameTaken('message');
      const after = await tx.messageTemplate.update({
        where: { id },
        data: { ...input, version: seen + 1 },
      });
      await this.audit.write(tx, actor, {
        action: 'updated',
        entity: asEntity(after),
        changes: changedFields(['name', 'text'], before, after),
      });
      return toAnswer(after);
    });
  }

  private inTurn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await oneAtATime(tx, 'messages');
      return work(tx);
    });
  }
}

const isTaken = async (tx: Tx, name: string, selfId?: string) =>
  (await tx.messageTemplate.count({
    where: {
      name: sameName(name),
      deletedAt: null,
      ...(selfId && { id: { not: selfId } }),
    },
  })) > 0;
