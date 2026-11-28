import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { UpsertLocationDto } from './dto/upsert-location.dto';
import { UpsertHoursDto } from './dto/upsert-hours.dto';
import { RestaurantAuditDecisionDto } from './dto/restaurant-audit-decision.dto';
import { MenusService } from '../menus/menus.service';
import { DishImageStorageService, UploadedDishImage } from '../menus/dish-image-storage.service';
import { hhMmToDate, isOpenNow, timeToHhMm, toNumber } from '../common/utils';

const restaurantInclude = {
  location: true,
  businessHours: { orderBy: { dayOfWeek: 'asc' as const } },
  cuisines: { include: { cuisine: true } },
} satisfies Prisma.RestaurantInclude;

const reviewInclude = {
  ...restaurantInclude,
  owner: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.RestaurantInclude;

@Injectable()
export class RestaurantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly menusService: MenusService,
    private readonly dishImageStorage: DishImageStorageService,
  ) {}

  async create(ownerId: string, dto: CreateRestaurantDto) {
    return this.prisma.restaurant.create({
      data: {
        ownerId,
        name: dto.name,
        description: dto.description,
        phone: dto.phone,
        email: dto.email,
        status: 'draft',
        cuisines: dto.cuisineIds?.length
          ? {
              create: dto.cuisineIds.map((cuisineId) => ({ cuisineId })),
            }
          : undefined,
      },
      include: restaurantInclude,
    }).then((r) => this.serialize(r));
  }

  async listMine(ownerId: string) {
    const rows = await this.prisma.restaurant.findMany({
      where: { ownerId },
      include: restaurantInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((r) => this.serialize(r));
  }

  async listPendingReview() {
    const rows = await this.prisma.restaurant.findMany({
      where: { status: 'pending_review' },
      include: reviewInclude,
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((restaurant) => ({
      ...this.serialize(restaurant),
      owner: restaurant.owner,
    }));
  }

  async listMyAuditResults(ownerId: string) {
    return this.prisma.restaurantAuditNotice.findMany({
      where: { ownerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async recordAuditDecision(id: string, dto: RestaurantAuditDecisionDto) {
    const reason = dto.reason.trim();
    if (reason.length < 3) {
      throw new BadRequestException('Escribe un motivo de al menos 3 caracteres');
    }

    let imageUrls: (string | null)[] = [];
    const notice = await this.prisma.$transaction(async (tx) => {
      const restaurant = await tx.restaurant.findUnique({
        where: { id },
        select: { id: true, ownerId: true, name: true, status: true, coverImageUrl: true },
      });

      if (!restaurant) throw new NotFoundException('Restaurante no encontrado');
      if (restaurant.status !== 'pending_review') {
        throw new ConflictException('Este restaurante ya no está pendiente de revisión');
      }
      if (!restaurant.ownerId) {
        throw new ConflictException('El restaurante no tiene un propietario para recibir el resultado');
      }

      if (dto.decision === 'rejected') {
        const categories = await tx.menuCategory.findMany({
          where: { restaurantId: id },
          select: { dishes: { select: { imageUrl: true } } },
        });
        imageUrls = [
          restaurant.coverImageUrl,
          ...categories.flatMap((category) => category.dishes.map((dish) => dish.imageUrl)),
        ];
      }

      const auditNotice = await tx.restaurantAuditNotice.create({
        data: {
          ownerId: restaurant.ownerId,
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          decision: dto.decision,
          reason,
          missingItems: dto.decision === 'changes_requested' ? dto.missingItems ?? [] : [],
        },
      });

      if (dto.decision === 'rejected') {
        const deleted = await tx.restaurant.deleteMany({
          where: { id, status: 'pending_review' },
        });
        if (deleted.count !== 1) {
          throw new ConflictException('Este restaurante ya no está pendiente de revisión');
        }
      } else {
        const updated = await tx.restaurant.updateMany({
          where: { id, status: 'pending_review' },
          data: { status: dto.decision === 'approved' ? 'active' : 'draft' },
        });
        if (updated.count !== 1) {
          throw new ConflictException('Este restaurante ya no está pendiente de revisión');
        }
      }

      return auditNotice;
    });

    const cleanupWarnings =
      dto.decision === 'rejected'
        ? await this.menusService.cleanupRestaurantImages(id, imageUrls)
        : [];

    return { decision: notice.decision, cleanupWarnings };
  }

  async getPublic(id: string, dayOfWeek?: number, timeHhMm?: string) {
    const restaurant = await this.prisma.restaurant.findFirst({
      where: { id, status: 'active' },
      include: restaurantInclude,
    });

    if (!restaurant) {
      throw new NotFoundException('Restaurante no encontrado');
    }

    return this.serialize(restaurant, dayOfWeek, timeHhMm);
  }

  async getOwned(id: string, userId: string, role: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id },
      include: restaurantInclude,
    });

    if (!restaurant) {
      throw new NotFoundException('Restaurante no encontrado');
    }

    this.assertOwner(restaurant.ownerId, userId, role);
    return this.serialize(restaurant);
  }

  async uploadCoverImage(
    id: string,
    userId: string,
    role: string,
    file: UploadedDishImage,
  ) {
    await this.requireOwned(id, userId, role);
    const uploaded = await this.dishImageStorage.upload(id, file);
    try {
      const result = await this.menusService.replaceRestaurantCoverImage(
        id,
        userId,
        role,
        uploaded.imageUrl,
      );
      return { coverImageUrl: uploaded.imageUrl, cleanupWarnings: result.cleanupWarnings };
    } catch (error) {
      const cleanupWarnings = await this.menusService.cleanupRestaurantImages(id, [uploaded.imageUrl]);
      if (cleanupWarnings.length) {
        throw new InternalServerErrorException(
          `No se pudo guardar la portada y no se pudo limpiar el archivo temporal: ${cleanupWarnings.join('; ')}`,
        );
      }
      throw error;
    }
  }

  async removeCoverImage(id: string, userId: string, role: string) {
    const result = await this.menusService.replaceRestaurantCoverImage(id, userId, role, null);
    return { coverImageUrl: null, cleanupWarnings: result.cleanupWarnings };
  }

  async update(id: string, userId: string, role: string, dto: UpdateRestaurantDto) {
    const restaurant = await this.requireOwned(id, userId, role);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.cuisineIds) {
        await tx.restaurantCuisine.deleteMany({ where: { restaurantId: id } });
        if (dto.cuisineIds.length) {
          await tx.restaurantCuisine.createMany({
            data: dto.cuisineIds.map((cuisineId) => ({ restaurantId: id, cuisineId })),
          });
        }
      }

      return tx.restaurant.update({
        where: { id: restaurant.id },
        data: {
          name: dto.name,
          description: dto.description,
          phone: dto.phone,
          email: dto.email,
        },
        include: restaurantInclude,
      });
    });

    return this.serialize(updated);
  }

  async submitForReview(id: string, userId: string, role: string) {
    await this.requireOwned(id, userId, role);
    const updated = await this.prisma.restaurant.update({
      where: { id },
      data: { status: 'pending_review' },
      include: restaurantInclude,
    });
    return this.serialize(updated);
  }

  async updateStatus(id: string, status: string) {
    const exists = await this.prisma.restaurant.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Restaurante no encontrado');
    if (exists.status === 'pending_review' || status === 'active') {
      throw new ConflictException('Usa el flujo de auditoría para publicar un restaurante');
    }

    const updated = await this.prisma.restaurant.update({
      where: { id },
      data: { status },
      include: restaurantInclude,
    });
    return this.serialize(updated);
  }


  async upsertLocation(id: string, userId: string, role: string, dto: UpsertLocationDto) {
    await this.requireOwned(id, userId, role);

    const location = await this.prisma.location.upsert({
      where: { restaurantId: id },
      create: {
        restaurantId: id,
        addressLine: dto.addressLine,
        neighborhood: dto.neighborhood,
        zipCode: dto.zipCode,
        city: dto.city,
        state: dto.state,
        latitude: dto.latitude,
        longitude: dto.longitude,
      },
      update: {
        addressLine: dto.addressLine,
        neighborhood: dto.neighborhood,
        zipCode: dto.zipCode,
        city: dto.city,
        state: dto.state,
        latitude: dto.latitude,
        longitude: dto.longitude,
      },
    });

    return this.serializeLocation(location);
  }

  async upsertHours(id: string, userId: string, role: string, dto: UpsertHoursDto) {
    await this.requireOwned(id, userId, role);

    await this.prisma.$transaction([
      this.prisma.businessHour.deleteMany({ where: { restaurantId: id } }),
      this.prisma.businessHour.createMany({
        data: dto.hours.map((hour) => ({
          restaurantId: id,
          dayOfWeek: hour.dayOfWeek,
          openTime: hhMmToDate(hour.openTime),
          closeTime: hhMmToDate(hour.closeTime),
          isClosed: hour.isClosed,
        })),
      }),
    ]);

    const hours = await this.prisma.businessHour.findMany({
      where: { restaurantId: id },
      orderBy: { dayOfWeek: 'asc' },
    });

    return hours.map((h) => this.serializeHour(h));
  }

  async remove(id: string, userId: string, role: string) {
    await this.requireOwned(id, userId, role);
    await this.prisma.restaurant.delete({ where: { id } });
    return { ok: true };
  }

  private async requireOwned(id: string, userId: string, role: string) {
    const restaurant = await this.prisma.restaurant.findUnique({ where: { id } });
    if (!restaurant) throw new NotFoundException('Restaurante no encontrado');
    this.assertOwner(restaurant.ownerId, userId, role);
    return restaurant;
  }

  private assertOwner(ownerId: string | null, userId: string, role: string) {
    if (role === 'admin') return;
    if (ownerId !== userId) {
      throw new ForbiddenException('No eres el dueño de este restaurante');
    }
  }

  serialize(
    restaurant: Prisma.RestaurantGetPayload<{ include: typeof restaurantInclude }>,
    dayOfWeek?: number,
    timeHhMm?: string,
  ) {
    const nowDay = dayOfWeek ?? new Date().getDay();
    const nowTime = timeHhMm ?? `${new Date().getHours().toString().padStart(2, '0')}:${new Date().getMinutes().toString().padStart(2, '0')}`;

    return {
      id: restaurant.id,
      ownerId: restaurant.ownerId,
      name: restaurant.name,
      description: restaurant.description,
      coverImageUrl: restaurant.coverImageUrl,
      phone: restaurant.phone,
      email: restaurant.email,
      rating: toNumber(restaurant.rating),
      reviewCount: restaurant.reviewCount,
      status: restaurant.status,
      createdAt: restaurant.createdAt,
      updatedAt: restaurant.updatedAt,
      location: restaurant.location ? this.serializeLocation(restaurant.location) : null,
      businessHours: restaurant.businessHours.map((h) => this.serializeHour(h)),
      cuisines: restaurant.cuisines.map((c) => c.cuisine),
      isOpen: isOpenNow(restaurant.businessHours, nowDay, nowTime),
    };
  }

  private serializeLocation(location: Prisma.LocationGetPayload<object>) {
    return {
      id: location.id,
      restaurantId: location.restaurantId,
      addressLine: location.addressLine,
      neighborhood: location.neighborhood,
      zipCode: location.zipCode,
      city: location.city,
      state: location.state,
      latitude: toNumber(location.latitude),
      longitude: toNumber(location.longitude),
    };
  }

  private serializeHour(hour: Prisma.BusinessHourGetPayload<object>) {
    return {
      id: hour.id,
      dayOfWeek: hour.dayOfWeek,
      openTime: timeToHhMm(hour.openTime),
      closeTime: timeToHhMm(hour.closeTime),
      isClosed: hour.isClosed,
    };
  }
}
