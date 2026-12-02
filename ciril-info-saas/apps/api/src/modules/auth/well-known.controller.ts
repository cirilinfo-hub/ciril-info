import { Controller, Get, Header, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { AssistantTokenService } from './assistant-token.service.js';
import { Public } from './decorators.js';

/** Standard discovery documents at the root of the API host (outside /api/v1). */
@ApiTags('assistant')
@Controller({ path: '.well-known', version: VERSION_NEUTRAL })
export class WellKnownController {
  constructor(private readonly assistantTokens: AssistantTokenService) {}

  /** Public keys that verify assistant tokens. Cached briefly so a new key is picked up within minutes. */
  @Public()
  @SkipThrottle()
  @Get('jwks.json')
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOperation({ summary: 'Public keys (JWKS) that verify the AI assistant tokens' })
  jwks() {
    return this.assistantTokens.jwks();
  }
}
