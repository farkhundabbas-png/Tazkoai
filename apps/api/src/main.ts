import 'reflect-metadata';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRuntimeEnvironment } from '@tazko/security';
import { AppModule } from './app.module.js';
import { RealtimeService } from './common/realtime.gateway.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export async function createTazkoApp() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ logger: false }),
  );

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(multipart, {
    limits: {
      fileSize: 15 * 1024 * 1024, // 15 MB strict upload limit
      files: 3,
    },
  });

  await app.register(cookie, {
    secret: process.env.SESSION_SECRET ?? 'dev-only-session-secret-change-in-production',
  });

  await app.register(cors, {
    origin: process.env.CORS_ORIGIN
      ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean)
      : ['http://localhost:3000'],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(rateLimit, {
    max: 400,
    timeWindow: '1 minute',
  });

  if (process.env.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('TAZKO AI — Production API')
      .setDescription('Unified AI Communication Chief of Staff & Adaptive Business OS REST API')
      .setVersion('1.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  return app;
}

async function bootstrap() {
  const envCheck = validateRuntimeEnvironment(process.env);
  if (!envCheck.ok) {
    console.error('TAZKO STARTUP REFUSED — Invalid environment configuration:');
    for (const err of envCheck.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  const app = await createTazkoApp();
  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port, '0.0.0.0');

  const realtime = app.get(RealtimeService);
  realtime.attach(app.getHttpServer());

  console.log(`TAZKO API running on http://localhost:${port} (OpenAPI docs: http://localhost:${port}/docs)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  bootstrap().catch((err) => {
    console.error('Failed to start TAZKO API:', err);
    process.exit(1);
  });
}
