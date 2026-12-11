import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { AuthError } from '@document-translator/auth';
import type { AuthenticatedRequest } from './audience';

// Kept for controllers that name it in @UseGuards; AuthGuard has already resolved the session.
@Injectable()
export class SessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.principal === undefined) throw new AuthError('unauthenticated');
    return true;
  }
}
