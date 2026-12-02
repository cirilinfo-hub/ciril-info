import { Inject, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AssistantTokenService } from '../../modules/auth/assistant-token.service.js';

/**
 * Rate limits per client IP, except AI assistant requests: those all arrive from the assistant's server, so they are
 * counted per customer session instead, or one busy customer would use up everyone's allowance. The token is fully
 * verified first, so a made-up header cannot be used to dodge the per-IP limits (on sign-in, for example).
 */
@Injectable()
export class ApiThrottlerGuard extends ThrottlerGuard {
  @Inject(AssistantTokenService) private readonly assistantTokens!: AssistantTokenService;

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const header = (req['headers'] as Record<string, string | undefined> | undefined)?.['authorization'];
    const claims = header?.startsWith('Bearer ') ? this.assistantTokens.verify(header.slice(7)) : null;
    return claims ? `assistant:${claims.sid}` : super.getTracker(req);
  }
}
