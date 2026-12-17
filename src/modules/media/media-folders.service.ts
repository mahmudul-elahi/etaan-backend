import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import type { CreateFolderDto, UpdateFolderDto } from './dto/media.schemas.js';

const withCounts = {
  _count: { select: { files: true, children: true } },
} as const;

type FolderRow = {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: Date;
  updatedAt: Date;
  _count: { files: number; children: number };
};

const toResponse = ({ _count, ...folder }: FolderRow) => ({
  ...folder,
  fileCount: _count.files,
  folderCount: _count.children,
});

@Injectable()
export class MediaFoldersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(parentId: string | null) {
    if (parentId) await this.assertExists(parentId);
    const folders = await this.prisma.mediaFolder.findMany({
      where: { parentId },
      include: withCounts,
      orderBy: { name: 'asc' },
    });
    return folders.map(toResponse);
  }

  async get(id: string) {
    const folder = await this.prisma.mediaFolder.findUnique({
      where: { id },
      include: withCounts,
    });
    if (!folder) throw new NotFoundException('Folder not found');
    return { ...toResponse(folder), path: await this.path(folder) };
  }

  async create({ name, parentId = null }: CreateFolderDto) {
    if (parentId) await this.assertExists(parentId);
    await this.assertNameFree(name, parentId);
    const folder = await this.prisma.mediaFolder.create({
      data: { name, parentId },
      include: withCounts,
    });
    return toResponse(folder);
  }

  async update(id: string, { name, parentId }: UpdateFolderDto) {
    const folder = await this.prisma.mediaFolder.findUnique({ where: { id } });
    if (!folder) throw new NotFoundException('Folder not found');

    const newParentId = parentId === undefined ? folder.parentId : parentId;
    if (parentId !== undefined && parentId !== null) {
      await this.assertExists(parentId);
      if (await this.isSameOrInside(parentId, id)) {
        throw new BadRequestException(
          'A folder cannot be moved into itself or one of its subfolders',
        );
      }
    }
    const newName = name ?? folder.name;
    if (newName !== folder.name || newParentId !== folder.parentId) {
      await this.assertNameFree(newName, newParentId, id);
    }
    const updated = await this.prisma.mediaFolder.update({
      where: { id },
      data: { name: newName, parentId: newParentId },
      include: withCounts,
    });
    return toResponse(updated);
  }

  /** Only an empty folder can be deleted, so files are never removed by accident. */
  async delete(id: string) {
    const folder = await this.prisma.mediaFolder.findUnique({
      where: { id },
      include: withCounts,
    });
    if (!folder) throw new NotFoundException('Folder not found');
    if (folder._count.files > 0 || folder._count.children > 0) {
      throw new ConflictException(
        'The folder is not empty. Move or delete its files and folders first.',
      );
    }
    await this.prisma.mediaFolder.delete({ where: { id } });
  }

  async assertExists(id: string) {
    const count = await this.prisma.mediaFolder.count({ where: { id } });
    if (count === 0) throw new NotFoundException('Folder not found');
  }

  private async assertNameFree(
    name: string,
    parentId: string | null,
    exceptId?: string,
  ) {
    const clash = await this.prisma.mediaFolder.findFirst({
      where: {
        parentId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId && { id: { not: exceptId } }),
      },
      select: { id: true },
    });
    if (clash)
      throw new ConflictException(
        `A folder named "${name}" already exists here`,
      );
  }

  /** Whether `folderId` is `ancestorId` or inside it, walking up from `folderId`. */
  private async isSameOrInside(
    folderId: string,
    ancestorId: string,
  ): Promise<boolean> {
    let current: string | null = folderId;
    while (current) {
      if (current === ancestorId) return true;
      const parent: { parentId: string | null } | null =
        await this.prisma.mediaFolder.findUnique({
          where: { id: current },
          select: { parentId: true },
        });
      current = parent?.parentId ?? null;
    }
    return false;
  }

  private async path(folder: {
    id: string;
    name: string;
    parentId: string | null;
  }) {
    const path = [{ id: folder.id, name: folder.name }];
    let parentId = folder.parentId;
    while (parentId) {
      const parent = await this.prisma.mediaFolder.findUnique({
        where: { id: parentId },
        select: { id: true, name: true, parentId: true },
      });
      if (!parent) break;
      path.unshift({ id: parent.id, name: parent.name });
      parentId = parent.parentId;
    }
    return path;
  }
}
