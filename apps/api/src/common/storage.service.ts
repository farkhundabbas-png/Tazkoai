import { BadRequestException, Injectable } from '@nestjs/common';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'application/pdf',
  'text/csv',
  'text/plain',
]);

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

@Injectable()
export class StorageService {
  private readonly baseDir = path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR ?? '.tazko-storage');

  async saveUpload(params: {
    workspaceId: string;
    category: 'media' | 'receipts' | 'rider-proof' | 'knowledge';
    mimeType: string;
    fileName: string;
    buffer: Buffer;
  }): Promise<{ key: string; url: string; sizeBytes: number; mimeType: string }> {
    if (!ALLOWED_MIME_TYPES.has(params.mimeType)) {
      throw new BadRequestException(`Unsupported attachment MIME type: ${params.mimeType}`);
    }
    if (params.buffer.byteLength > MAX_FILE_BYTES) {
      throw new BadRequestException(`File exceeds maximum size of ${MAX_FILE_BYTES / (1024 * 1024)} MB`);
    }

    const safeExt = path.extname(params.fileName).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
    const fileId = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${safeExt}`;
    const relKey = path.join(params.workspaceId, params.category, fileId);
    const fullPath = path.join(this.baseDir, relKey);

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, params.buffer);

    return {
      key: relKey.replace(/\\/g, '/'),
      url: `/api/v1/storage/${encodeURIComponent(params.workspaceId)}/${params.category}/${fileId}`,
      sizeBytes: params.buffer.byteLength,
      mimeType: params.mimeType,
    };
  }
}
