import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AuditService } from '../../audit/audit.service';
import {
  type AuditedRequest,
  auditContext,
} from '../../audit/audit.interceptor';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() private readonly audit?: AuditService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles) return true;

    const request = context.switchToHttp().getRequest<AuditedRequest>();
    const { user } = request;
    if (user && requiredRoles.some((role) => user.role === role)) return true;

    this.audit?.emit({ ...auditContext(request), result: 'denied' });
    throw new ForbiddenException(
      user ? 'Insufficient permissions' : 'User not authenticated',
    );
  }
}
