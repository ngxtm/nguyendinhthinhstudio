import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { PrismaService } from '../prisma/prisma.service';
import {
  previewLabelUsage,
  removeDirectAssignments,
} from '../albums/album-label-usage';
import { ConfigService } from '@nestjs/config';
import { automaticScan } from '../albums/ai-suggestions/album-scan.config';
import {
  readMeaning,
  saveMeaning,
} from '../albums/ai-suggestions/label-guidance';
import {
  deleteUnusedLabel,
  writeClassification,
} from '../albums/album-label-locks';
import {
  validateParent,
  rebuildInheritedCategories,
} from '../albums/category-assignments';
import { RecommendationService } from '../albums/recommendation.service';
import { publicAlbum } from '../albums/public-album';
import { localizePublicCategories } from '../content-translations/public-content';
import type { PublicLocale } from '@ndt/types';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly recommendations: RecommendationService,
  ) {}

  private readonly publishedAlbumFilter = {
    album: publicAlbum,
  } as const;

  private publicCategorySelect() {
    return {
      id: true,
      name: true,
      slug: true,
      description: true,
      parentId: true,
      showInNavigation: true,
      navigationOrder: true,
      updatedAt: true,
      _count: {
        select: {
          albums: { where: this.publishedAlbumFilter },
        },
      },
    } as const;
  }

  private presentPublicCategory(category: any) {
    const { _count, ...rest } = category;
    // Visitors are not told how many albums there are.
    return {
      ...rest,
      hasAlbums: _count.albums > 0,
    };
  }

  async findPublicNavigation(locale: PublicLocale = 'vi') {
    const rows = await this.prisma.category.findMany({
      where: {
        showInNavigation: true,
        albums: { some: this.publishedAlbumFilter },
      },
      select: this.publicCategorySelect(),
      orderBy: [{ navigationOrder: 'asc' }, { name: 'asc' }],
    });

    const nodes = rows.map((row) => ({
      ...this.presentPublicCategory(row),
      children: [] as any[],
    }));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const roots: typeof nodes = [];

    for (const node of nodes) {
      const parent = node.parentId ? byId.get(node.parentId) : undefined;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }

    return localizePublicCategories(this.prisma, locale, roots);
  }

  async findIndexable() {
    const rows = await this.prisma.category.findMany({
      where: { albums: { some: this.publishedAlbumFilter } },
      select: this.publicCategorySelect(),
      orderBy: [{ navigationOrder: 'asc' }, { name: 'asc' }],
    });

    return rows.map((row) => this.presentPublicCategory(row));
  }

  async findPublicBySlug(slug: string, locale: PublicLocale = 'vi') {
    const category = await this.prisma.category.findUnique({
      where: { slug },
      select: {
        ...this.publicCategorySelect(),
        parent: { select: { id: true, name: true, slug: true } },
      },
    });

    if (!category) {
      throw new NotFoundException(`Category với slug "${slug}" không tồn tại`);
    }

    const [result] = await localizePublicCategories(this.prisma, locale, [
      this.presentPublicCategory(category),
    ]);
    return result;
  }

  async create(createCategoryDto: CreateCategoryDto) {
    // Check if name or slug already exists
    const existing = await this.prisma.category.findFirst({
      where: {
        OR: [
          { name: createCategoryDto.name },
          { slug: createCategoryDto.slug },
        ],
      },
    });

    if (existing) {
      if (existing.name === createCategoryDto.name) {
        throw new ConflictException(
          `Category với tên "${createCategoryDto.name}" đã tồn tại`,
        );
      }
      if (existing.slug === createCategoryDto.slug) {
        throw new ConflictException(
          `Category với slug "${createCategoryDto.slug}" đã tồn tại`,
        );
      }
    }

    // Validate parent if provided
    if (createCategoryDto.parentId) {
      const parent = await this.prisma.category.findUnique({
        where: { id: createCategoryDto.parentId },
      });

      if (!parent) {
        throw new BadRequestException(
          `Parent category với ID "${createCategoryDto.parentId}" không tồn tại`,
        );
      }
    }

    const { aiMeaning, ...data } = createCategoryDto;
    const aiScan = automaticScan(this.config, data.name, aiMeaning);
    // The scan must not start before its guidance is saved.
    return writeClassification(this.prisma, async (tx) => {
      const category = await tx.category.create({
        data: { ...data, aiScan },
        include: {
          aiScan: !!aiScan && { select: { id: true } },
          parent: true,
          children: true,
          _count: {
            select: { albums: true, children: true },
          },
        },
      });
      if (aiMeaning)
        await saveMeaning(tx, { categoryId: category.id }, aiMeaning);
      return category;
    });
  }

  async findAll(locale: PublicLocale = 'vi') {
    const categories = await this.listCategories('public');
    return localizePublicCategories(this.prisma, locale, categories);
  }

  findAdminAll() {
    // Match the links that prevent deletion, including drafts and inherited links.
    return this.listCategories('admin');
  }

  private async listCategories(scope: 'public' | 'admin') {
    const categories = await this.prisma.category.findMany({
      include: {
        parent: true,
        children: true,
        _count: {
          select: {
            albums: scope === 'admin' ? true : { where: this.publishedAlbumFilter },
            children: true,
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    });

    return categories.map(({ _count, ...category }) => ({
      ...category,
      ...(scope === 'admin'
        ? { albumCount: _count.albums }
        : { hasAlbums: _count.albums > 0 }),
      childrenCount: _count.children,
    }));
  }

  async findOne(id: string, locale: PublicLocale = 'vi') {
    const category = await this.prisma.category.findUnique({
      where: { id },
      include: {
        parent: true,
        children: true,
        _count: {
          select: {
            albums: { where: this.publishedAlbumFilter },
            children: true,
          },
        },
      },
    });

    if (!category) {
      throw new NotFoundException(`Category với ID "${id}" không tồn tại`);
    }

    const [result] = await localizePublicCategories(this.prisma, locale, [
      {
        ...category,
        hasAlbums: category._count.albums > 0,
        childrenCount: category._count.children,
        _count: undefined,
      },
    ]);
    return result;
  }

  async update(id: string, { aiMeaning, ...dto }: UpdateCategoryDto) {
    const result = await writeClassification(this.prisma, async (tx) => {
      const current = await tx.category.findUnique({
        where: { id },
        select: { parentId: true },
      });
      if (!current) throw new NotFoundException('Không tìm thấy danh mục');

      const moving =
        dto.parentId !== undefined && dto.parentId !== current.parentId;
      if (moving) await validateParent(tx, id, dto.parentId);
      if (dto.name || dto.slug) {
        const conflict = await tx.category.findFirst({
          where: {
            id: { not: id },
            OR: [
              ...(dto.name ? [{ name: dto.name }] : []),
              ...(dto.slug ? [{ slug: dto.slug }] : []),
            ],
          },
        });
        if (conflict) {
          throw new ConflictException(
            conflict.name === dto.name
              ? 'Tên danh mục đã tồn tại'
              : 'Đường dẫn danh mục đã tồn tại',
          );
        }
      }
      const updated = await tx.category.update({
        where: { id },
        data: dto,
        include: {
          parent: true,
          children: true,
          _count: { select: { albums: true, children: true } },
        },
      });
      // Omitted by clients that do not know the field.
      if (typeof aiMeaning === 'string')
        await saveMeaning(tx, { categoryId: id }, aiMeaning);
      if (moving) {
        // Every descendant also links to this node, directly or by inheritance.
        const affected = await tx.albumCategory.findMany({
          where: { categoryId: id },
          select: { albumId: true },
        });
        await rebuildInheritedCategories(
          tx,
          affected.map((row) => row.albumId),
        );
      }
      return updated;
    });
    this.recommendations.clearCache();
    return result;
  }

  remove(id: string, usageVersion: string) {
    return deleteUnusedLabel(this.prisma, 'category', id, usageVersion);
  }

  async aiGuidance(id: string) {
    return { meaning: await readMeaning(this.prisma, { categoryId: id }) };
  }

  checkUsage(id: string) {
    return previewLabelUsage(this.prisma, 'category', id);
  }

  async bulkRemoveFromAlbums(id: string, usageVersion: string) {
    const removed = await removeDirectAssignments(this.prisma, 'category', id, usageVersion);
    if (removed) this.recommendations.clearCache();
    return {
      removed,
      message: `Đã gỡ danh mục gán trực tiếp khỏi ${removed} bộ ảnh`,
    };
  }
}
