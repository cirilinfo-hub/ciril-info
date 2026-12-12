import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { Express, Request, Response } from 'express';
import type { Env } from './config/env.js';
import { assistantDocument } from './common/openapi/assistant-openapi.js';

/**
 * API descriptions. The complete one (admin included) with its browser view at /api/docs, only outside production or
 * when SWAGGER_ENABLED is on. Always: /api/v1/assistant/openapi.json, the customer-facing part the AI assistant may
 * call, for its gateway to read. Call before the app starts listening.
 */
export function setupApiDocs(app: NestExpressApplication, config: ConfigService<Env, true>, isProd: boolean) {
  const doc = new DocumentBuilder()
    .setTitle('CirilInfo SaaS API')
    .setDescription('REST API for the CirilInfo public website, customer portal and admin portal.')
    .setVersion('1.0')
    .addBearerAuth()
    .addCookieAuth('ci_rt_customer')
    .build();
  let full: OpenAPIObject | undefined;
  const fullDocument = () => (full ??= SwaggerModule.createDocument(app, doc));

  if (!isProd || config.get('SWAGGER_ENABLED', { infer: true })) {
    SwaggerModule.setup('api/docs', app, fullDocument, { jsonDocumentUrl: 'api/docs/openapi.json' });
  }

  let forAssistant: OpenAPIObject | undefined;
  (app.getHttpAdapter().getInstance() as Express).get('/api/v1/assistant/openapi.json', (_req: Request, res: Response) => {
    forAssistant ??= assistantDocument(fullDocument(), config.get('API_URL', { infer: true }));
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(forAssistant);
  });
}
