import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { redactSensitiveData } from '@tazko/security';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let details: unknown;
    let code: string | undefined;
    let warnings: unknown;

    if (exception instanceof ZodError) {
      status = HttpStatus.BAD_REQUEST;
      message = 'Validation failed';
      details = exception.errors.map((e) => ({ path: e.path.join('.'), message: e.message }));
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resp = exception.getResponse();
      if (typeof resp === 'string') {
        message = resp;
      } else if (typeof resp === 'object' && resp !== null) {
        const obj = resp as Record<string, unknown>;
        message = (obj.message as string | string[]) ?? exception.message;
        if (typeof obj.code === 'string') code = obj.code;
        if (Array.isArray(obj.warnings)) warnings = obj.warnings;
      }
    } else if (exception instanceof Error) {
      this.logger.error(
        `Unhandled error on ${request.method} ${request.url}: ${redactSensitiveData(exception.message)}`,
      );
      message = process.env.NODE_ENV === 'production' ? 'Internal server error' : exception.message;
    }

    void reply.status(status).send({
      statusCode: status,
      error: HttpStatus[status] ?? 'ERROR',
      message,
      ...(code ? { code } : {}),
      ...(warnings ? { warnings } : {}),
      ...(details ? { details } : {}),
      timestamp: new Date().toISOString(),
    });
  }
}
