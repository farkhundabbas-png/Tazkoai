import { BadRequestException, Body, ConflictException, Controller, Get, HttpException, HttpStatus, Inject, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import { prisma } from '@tazko/database';
import { hashToken } from '@tazko/security';
import type { FastifyReply, FastifyRequest } from 'fastify';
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

const ALLOWED_RIDER_PROOF_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

@Controller('api/v1/public')
export class PublicPortalController {
  private readonly rateWindows = new Map<string, number[]>();

  constructor(
    @Inject(NextGenService) private readonly nextgen: NextGenService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  private enforceRateLimit(req: FastifyRequest, bucket: string, maxRequests: number, windowMs = 60_000) {
    const ip = req.ip || 'unknown';
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const recent = (this.rateWindows.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      throw new HttpException('Too many requests. Please wait a minute and try again.', HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.rateWindows.set(key, recent);
  }

  // --- Mutual Trust Ledger Public Customer Passbook ---
  @PublicRoute()
  @Get('passbook/:token')
  getPassbook(@Param('token') token: string, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
    reply.header('Cache-Control', 'private, no-store');
    return this.nextgen.getPublicPassbook(token);
  }

  @PublicRoute()
  @Get('passbook/:token/proof')
  async getPassbookProof(@Param('token') token: string, @Res() reply: FastifyReply) {
    const ref = await this.nextgen.getPublicPassbookProof(token);
    const { buffer, mimeType } = await this.storage.readObject(ref);
    reply.header('Content-Type', mimeType);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
    reply.header('Cache-Control', 'private, no-store');
    return reply.send(buffer);
  }

  @PublicRoute()
  @Post('passbook/:token/respond')
  respondPassbook(@Param('token') token: string, @Req() req: FastifyRequest, @Body() body: unknown) {
    this.enforceRateLimit(req, 'passbook_respond', 25);
    const data = PassbookRespondSchema.parse(body);
    return this.nextgen.respondPublicPassbook(token, data.action, data.note);
  }

  // --- Customer Digital Ordering Link ---
  @PublicRoute()
  @Get('shop/:slug')
  getShopCatalog(@Param('slug') slug: string, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header('X-Robots-Tag', 'noindex, nofollow');
    return this.nextgen.getPublicShopCatalog(slug);
  }

  @PublicRoute()
  @Post('shop/:slug/orders')
  submitCustomerOrder(@Param('slug') slug: string, @Req() req: FastifyRequest, @Body() body: unknown) {
    this.enforceRateLimit(req, `shop_order_${slug}`, 20);
    const data = PublicOrderSchema.parse(body);
    return this.nextgen.submitPublicCustomerOrder({ slug, ...data });
  }

  // --- Rider Mobile Camera Proof Photo Upload (Expiring Token Scoped, Strict Image MIME) ---
  @PublicRoute()
  @Post('rider/:token/proof')
  async uploadRiderProof(@Param('token') token: string, @Req() req: FastifyRequest) {
    this.enforceRateLimit(req, 'rider_proof', 25);
    const order = await prisma.order.findFirst({
      where: {
        riderTokenHash: hashToken(token),
        riderTokenExpiresAt: { gt: new Date() },
      },
    });
    if (!order) throw new NotFoundException('Invalid or expired rider delivery token');
    if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
      throw new ConflictException(`Cannot upload delivery proof for an order that is already ${order.status}.`);
    }

    let buffer: Buffer;
    let mimeType = 'image/jpeg';
    let filename = `rider-proof-${order.orderNumber}.jpg`;

    if (
      typeof (req as FastifyRequest & { file?: () => Promise<{ toBuffer: () => Promise<Buffer>; mimetype: string; filename: string }> }).file === 'function' &&
      req.isMultipart?.()
    ) {
      const part = await (req as FastifyRequest & { file: () => Promise<{ toBuffer: () => Promise<Buffer>; mimetype: string; filename: string } | undefined> }).file();
      if (!part) throw new BadRequestException('No proof image uploaded');
      buffer = await part.toBuffer();
      mimeType = (part.mimetype || mimeType).toLowerCase();
      filename = part.filename || filename;
    } else {
      const b = req.body as { imageBase64?: string; mimeType?: string } | undefined;
      if (!b?.imageBase64) throw new BadRequestException('Proof image file or imageBase64 is required');
      buffer = Buffer.from(b.imageBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      mimeType = (b.mimeType || mimeType).toLowerCase();
    }

    if (!ALLOWED_RIDER_PROOF_MIMES.has(mimeType)) {
      throw new BadRequestException('Only JPEG, PNG, or WEBP delivery proof images are allowed');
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

    await prisma.order.update({
      where: { id: order.id },
      data: { proofPhotoUrl: stored.url },
    });

    // Zero internal workspaceId exposure to unauthenticated rider token caller
    return { ok: true, proofUploaded: true, sizeBytes: buffer.length };
  }
}
