import { BadRequestException, Controller, Get, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { RequirePermission, type AuthenticatedRequest } from '../../common/auth.guard.js';
import { StorageService } from '../../common/storage.service.js';

@ApiTags('Object Storage & Media Uploads')
@Controller('api/v1/workspaces/:workspaceId/storage')
export class StorageController {
  constructor(@Inject(StorageService) private readonly storage: StorageService) {}

  @RequirePermission('inbox:reply')
  @Post('upload/:category')
  async uploadFile(
    @Param('workspaceId') workspaceId: string,
    @Param('category') categoryRaw: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const category = categoryRaw as 'media' | 'receipts' | 'rider-proof' | 'knowledge';
    if (!['media', 'receipts', 'rider-proof', 'knowledge'].includes(category)) {
      throw new BadRequestException('Invalid storage category');
    }

    const file = await (req as unknown as { file: () => Promise<{ filename: string; mimetype: string; toBuffer: () => Promise<Buffer> } | undefined> }).file();
    if (!file) {
      throw new BadRequestException('Multipart file field is required');
    }

    const buffer = await file.toBuffer();
    const saved = await this.storage.saveUpload({
      workspaceId,
      category,
      mimeType: file.mimetype,
      fileName: file.filename,
      buffer,
    });

    return { upload: saved };
  }

  @RequirePermission('inbox:read')
  @Get(':category/:fileId')
  async downloadFile(
    @Param('workspaceId') workspaceId: string,
    @Param('category') categoryRaw: string,
    @Param('fileId') fileId: string,
    @Res() reply: FastifyReply,
  ) {
    const category = categoryRaw as 'media' | 'receipts' | 'rider-proof' | 'knowledge';
    if (!['media', 'receipts', 'rider-proof', 'knowledge'].includes(category)) {
      throw new BadRequestException('Invalid storage category');
    }

    const obj = await this.storage.readObject({ workspaceId, category, fileId });
    void reply
      .header('Content-Type', obj.mimeType)
      .header('X-Content-Type-Options', 'nosniff')
      .send(obj.buffer);
  }
}
