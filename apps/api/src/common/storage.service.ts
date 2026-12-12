import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'audio/mp4',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
]);

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

@Injectable()
export class StorageService {
  private readonly baseDir = path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR ?? '.tazko-storage');
  private readonly s3Client: S3Client | null;
  private readonly bucket = process.env.S3_BUCKET ?? 'tazko-media';

  constructor() {
    if (process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY) {
      this.s3Client = new S3Client({
        region: process.env.S3_REGION ?? 'us-east-1',
        endpoint: process.env.S3_ENDPOINT || undefined,
        forcePathStyle: Boolean(process.env.S3_ENDPOINT),
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY_ID,
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
        },
      });
    } else {
      this.s3Client = null;
    }
  }

  getBackendType(): 's3' | 'local_disk' {
    return this.s3Client ? 's3' : 'local_disk';
  }

  async saveUpload(params: {
    workspaceId: string;
    category: 'media' | 'receipts' | 'rider-proof' | 'knowledge';
    mimeType: string;
    fileName: string;
    buffer: Buffer;
  }): Promise<{ key: string; url: string; sizeBytes: number; mimeType: string; backend: 's3' | 'local_disk' }> {
    const cleanMime = params.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_MIME_TYPES.has(cleanMime)) {
      throw new BadRequestException(`Unsupported attachment MIME type: ${params.mimeType}`);
    }
    if (params.buffer.byteLength === 0) {
      throw new BadRequestException('Uploaded file is empty');
    }
    if (params.buffer.byteLength > MAX_FILE_BYTES) {
      throw new BadRequestException(`File exceeds maximum size of ${MAX_FILE_BYTES / (1024 * 1024)} MB`);
    }

    const extByMime: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'audio/mpeg': '.mp3',
      'audio/mp3': '.mp3',
      'audio/ogg': '.ogg',
      'audio/wav': '.wav',
      'audio/webm': '.webm',
      'audio/mp4': '.m4a',
      'application/pdf': '.pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
      'text/csv': '.csv',
      'text/plain': '.txt',
    };
    const safeExt = extByMime[cleanMime] ?? '.bin';
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(params.workspaceId)) {
      throw new BadRequestException('Invalid workspace identifier');
    }
    const fileId = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${safeExt}`;
    const relKey = `${params.workspaceId}/${params.category}/${fileId}`;

    if (this.s3Client) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: relKey,
          Body: params.buffer,
          ContentType: cleanMime,
          Metadata: { workspaceId: params.workspaceId, category: params.category },
        }),
      );
    } else {
      const fullPath = path.join(this.baseDir, params.workspaceId, params.category, fileId);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, params.buffer);
    }

    return {
      key: relKey,
      url: `/api/v1/workspaces/${encodeURIComponent(params.workspaceId)}/storage/${params.category}/${fileId}`,
      sizeBytes: params.buffer.byteLength,
      mimeType: cleanMime,
      backend: this.getBackendType(),
    };
  }

  async readObject(params: {
    workspaceId: string;
    category: 'media' | 'receipts' | 'rider-proof' | 'knowledge';
    fileId: string;
  }): Promise<{ buffer: Buffer; mimeType: string }> {
    if (params.fileId.includes('..') || params.fileId.includes('/') || params.fileId.includes('\\')) {
      throw new BadRequestException('Invalid file identifier');
    }
    const relKey = `${params.workspaceId}/${params.category}/${params.fileId}`;

    if (this.s3Client) {
      try {
        const res = await this.s3Client.send(new GetObjectCommand({ Bucket: this.bucket, Key: relKey }));
        const bytes = await res.Body?.transformToByteArray();
        if (!bytes) throw new NotFoundException('Object not found');
        return { buffer: Buffer.from(bytes), mimeType: res.ContentType ?? 'application/octet-stream' };
      } catch {
        throw new NotFoundException('Stored object not found in this workspace');
      }
    }

    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(params.workspaceId)) {
      throw new BadRequestException('Invalid workspace identifier');
    }
    const fullPath = path.join(this.baseDir, params.workspaceId, params.category, params.fileId);
    const resolvedBase = path.resolve(this.baseDir, params.workspaceId);
    const resolvedFull = path.resolve(fullPath);
    if (!resolvedFull.startsWith(resolvedBase + path.sep)) {
      throw new BadRequestException('Invalid storage path');
    }

    try {
      const buffer = await fs.readFile(fullPath);
      const ext = path.extname(params.fileId).toLowerCase();
      const mimeByExt: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.mp3': 'audio/mpeg',
        '.ogg': 'audio/ogg',
        '.wav': 'audio/wav',
        '.webm': 'audio/webm',
        '.pdf': 'application/pdf',
        '.csv': 'text/csv',
        '.txt': 'text/plain',
      };
      return { buffer, mimeType: mimeByExt[ext] ?? 'application/octet-stream' };
    } catch {
      throw new NotFoundException('Stored object not found in this workspace');
    }
  }
}
