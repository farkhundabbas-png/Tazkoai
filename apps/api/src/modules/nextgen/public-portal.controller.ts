import { BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { prisma } from '@tazko/database';
import { hashToken } from '@tazko/security';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { PublicRoute } from '../../common/auth.guard.js';
import { StorageService } from '../../common/storage.service.js';
import { NextGenService } from './nextgen.service.js';

const PassbookRespondSchema = z.object({
  action: z.enum(['CONFIRM', 'DISPUTE']),
  note: z.string().max(400).optional(),
});

const PublicOrderSchema = z.object({
  customerName: z.string().min(2).max(120),
  customerPhone: z.string().min(6).max(32),
  deliveryAddress: z.string().max(400).optional(),
  deliveryNotes: z.string().max(400).optional(),
  idempotencyKey: z.string().min(6).max(120),
  items: z
    .array(
      z.object({
        rateListItemId: z.string().min(1),
        quantity: z.union([z.number(), z.string()]),
      }),
    )
    .min(1),
});

@Controller('api/v1/public')
export class PublicPortalController {
  constructor(
    @Inject(NextGenService) private readonly nextgen: NextGenService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  // --- Mutual Trust Ledger Public Customer Passbook ---
  @PublicRoute()
  @Get('passbook/:token')
  getPassbook(@Param('token') token: string) {
    return this.nextgen.getPublicPassbook(token);
  }

  @PublicRoute()
  @Post('passbook/:token/respond')
  respondPassbook(@Param('token') token: string, @Body() body: unknown) {
    const data = PassbookRespondSchema.parse(body);
    return this.nextgen.respondPublicPassbook(token, data.action, data.note);
  }

  // --- Customer Digital Ordering Link ---
  @PublicRoute()
  @Get('shop/:slug')
  getShopCatalog(@Param('slug') slug: string) {
    return this.nextgen.getPublicShopCatalog(slug);
  }

  @PublicRoute()
  @Post('shop/:slug/orders')
  submitCustomerOrder(@Param('slug') slug: string, @Body() body: unknown) {
    const data = PublicOrderSchema.parse(body);
    return this.nextgen.submitPublicCustomerOrder({ slug, ...data });
  }

  // --- Rider Mobile Camera Proof Photo Upload (Expiring Token Scoped) ---
  @PublicRoute()
  @Post('rider/:token/proof')
  async uploadRiderProof(@Param('token') token: string, @Req() req: FastifyRequest) {
    const order = await prisma.order.findFirst({
      where: {
        riderTokenHash: hashToken(token),
        riderTokenExpiresAt: { gt: new Date() },
      },
    });
    if (!order) throw new NotFoundException('Invalid or expired rider delivery token');

    let buffer: Buffer;
    let mimeType = 'image/jpeg';
    let filename = `rider-proof-${order.orderNumber}.jpg`;

    if (typeof (req as FastifyRequest & { file?: () => Promise<{ toBuffer: () => Promise<Buffer>; mimetype: string; filename: string }> }).file === 'function' && req.isMultipart?.()) {
      const part = await (req as FastifyRequest & { file: () => Promise<{ toBuffer: () => Promise<Buffer>; mimetype: string; filename: string } | undefined> }).file();
      if (!part) throw new BadRequestException('No proof image uploaded');
      buffer = await part.toBuffer();
      mimeType = part.mimetype || mimeType;
      filename = part.filename || filename;
    } else {
      const b = req.body as { imageBase64?: string; mimeType?: string } | undefined;
      if (!b?.imageBase64) throw new BadRequestException('Proof image file or imageBase64 is required');
      buffer = Buffer.from(b.imageBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      mimeType = b.mimeType || mimeType;
    }

    if (buffer.length === 0 || buffer.length > 8 * 1024 * 1024) {
      throw new BadRequestException('Proof image must be between 1 byte and 8MB');
    }

    const stored = await this.storage.saveUpload({
      workspaceId: order.workspaceId,
      category: 'rider-proof',
      fileName: filename,
      mimeType,
      buffer,
    });

    const proofPhotoUrl = stored.url;
    await prisma.order.update({
      where: { id: order.id },
      data: { proofPhotoUrl },
    });

    return { ok: true, storageKey: stored.key, proofPhotoUrl, sizeBytes: buffer.length };
  }
}
