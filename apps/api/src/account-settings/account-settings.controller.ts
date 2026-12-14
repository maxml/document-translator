import { Controller, Get, Inject, Req } from '@nestjs/common';
import { AuthError } from '@document-translator/auth';
import type { Plans } from '@document-translator/plans';
import { PLANS } from '../app.tokens';
import { AuthenticatedRequest } from '../auth/audience';

@Controller('account')
export class AccountSettingsController {
  constructor(@Inject(PLANS) private readonly plans: Plans) {}

  @Get('settings')
  async settings(@Req() request: AuthenticatedRequest): Promise<{
    email: string;
    plan: string;
    limits: {
      maxPdfBytes: number;
      maxTextBytes: number;
      maxPdfPages: number;
      maxTranslationsAtOnce: number;
    };
  }> {
    const accountId = request.principal?.accountId;
    if (!accountId) {
      throw new AuthError('unauthenticated');
    }
    const email = await this.plans.emailOf(accountId);
    const limits = await this.plans.limitsFor(accountId);
    return {
      email,
      plan: limits.plan,
      limits: {
        maxPdfBytes: limits.maxPdfBytes,
        maxTextBytes: limits.maxTextBytes,
        maxPdfPages: limits.maxPdfPages,
        maxTranslationsAtOnce: limits.maxTranslationsAtOnce,
      },
    };
  }
}
