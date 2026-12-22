import { randomUUID } from 'crypto';
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { catchError, tap, throwError } from 'rxjs';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import type { VerifiedUser } from '../auth/jwt-verifier';
import { AuditService } from './audit.service';

// Only a controller can attach these details after validation. Actor and
// correlation IDs always come from the original authenticated request.
export const AUDIT_DETAILS = Symbol('auditDetails');
export type AuditedRequest = Request & {
  user?: VerifiedUser;
  requestId?: string;
  [AUDIT_DETAILS]?: {
    action: string;
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  };
};

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles?.includes('admin')) return next.handle();

    const request = context.switchToHttp().getRequest<AuditedRequest>();
    const { requestId, actorId, action } = auditContext(request);
    const resourceId =
      request.params?.id ?? request.params?.albumId ?? request.params?.imageId;
    const details = () => {
      const custom = request[AUDIT_DETAILS];
      return {
        actorId,
        requestId,
        action: custom?.action ?? action,
        resourceType:
          custom?.resourceType ??
          (request.baseUrl?.replace(/^\//, '') || undefined),
        resourceId: custom?.resourceId ?? resourceId,
        metadata: custom?.metadata,
      };
    };

    return next.handle().pipe(
      tap(() => {
        this.audit.emit({ ...details(), result: 'success' });
      }),
      catchError((error: unknown) => {
        const event = details();
        const failure = error as { status?: unknown; statusCode?: unknown };
        const status = failure?.status ?? failure?.statusCode;
        this.audit.emit({
          ...event,
          result: 'failed',
          metadata: {
            ...event.metadata,
            status: typeof status === 'number' ? status : 500,
          },
        });
        return throwError(() => error);
      }),
    );
  }
}

export function auditContext(request: AuditedRequest) {
  const route = request.route as { path?: string } | undefined;
  return {
    actorId: request.user?.userId,
    requestId: ensureRequestId(request),
    action: `${request.method?.toLowerCase() ?? 'unknown'} ${route?.path ?? request.path ?? 'unknown'}`,
  };
}

export function ensureRequestId(request: AuditedRequest): string {
  const existing = request.headers?.['x-request-id'];
  const value = Array.isArray(existing) ? existing[0] : existing;
  const requestId =
    typeof value === 'string' && value.length <= 128 ? value : randomUUID();
  request.requestId = requestId;
  if (request.res?.setHeader) request.res.setHeader('x-request-id', requestId);
  return requestId;
}
