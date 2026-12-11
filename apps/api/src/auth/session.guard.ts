import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { AUTH } from '../app.tokens';
import { getBearerToken } from './index';
import type { AuthService } from './index';

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(AUTH) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const raw = request?.headers?.authorization;
    const authorization = Array.isArray(raw) ? raw[0] : raw;

    let user: unknown = null;
    try {
      const token = getBearerToken(authorization);
      if (token) {
        user = await this.auth.verifyToken(token);
      }
    } catch {
      user = null;
    }

    if (!user) {
      throw new HttpException({ message: 'unauthorized' }, 401);
    }
    return true;
  }
}
