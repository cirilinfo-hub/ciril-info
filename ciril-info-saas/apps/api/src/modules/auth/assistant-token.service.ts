import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Env } from '../../config/env.js';
import type { AssistantClaims } from './auth.types.js';

export interface PublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  kid: string;
  alg: 'ES256';
  use: 'sig';
}

/**
 * Short-lived ES256 tokens that let the AI assistant act for a signed-in customer. The AI agent gateway checks them
 * against the public key at /.well-known/jwks.json (it never sees our HS256 secret), then calls this API with them.
 * They are tied to one session (signing out or a password reset ends them at once, as for access tokens) and to one
 * organisation, and the auth guard lets them do only what an assistant should (see assistant-policy.ts).
 */
@Injectable()
export class AssistantTokenService {
  private readonly key: { privatePem: string; publicPem: string; jwk: PublicJwk } | null;
  private readonly issuer: string;
  private readonly audience: string;
  private readonly ttl: number;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService<Env, true>,
  ) {
    this.issuer = config.get('API_URL', { infer: true }).replace(/\/$/, '');
    this.audience = config.get('ASSISTANT_JWT_AUDIENCE', { infer: true });
    this.ttl = config.get('ASSISTANT_TOKEN_TTL_SECONDS', { infer: true });
    const raw = config.get('ASSISTANT_JWT_PRIVATE_KEY', { infer: true });
    this.key = raw ? AssistantTokenService.load(Buffer.from(raw, 'base64').toString('utf8')) : null;
  }

  /** Reads the key and refuses anything but a P-256 EC private key, so a wrong key fails at boot, not on first use. */
  static load(pem: string) {
    const priv = createPrivateKey(pem);
    if (priv.asymmetricKeyType !== 'ec' || priv.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('ASSISTANT_JWT_PRIVATE_KEY must be an EC P-256 (prime256v1) private key for ES256.');
    }
    const pub = createPublicKey(priv);
    const { x, y } = pub.export({ format: 'jwk' }) as { x: string; y: string };
    // RFC 7638 thumbprint: a key id that changes whenever the key does, with nothing to configure.
    const kid = createHash('sha256').update(JSON.stringify({ crv: 'P-256', kty: 'EC', x, y })).digest('base64url');
    return {
      privatePem: priv.export({ format: 'pem', type: 'pkcs8' }).toString(),
      publicPem: pub.export({ format: 'pem', type: 'spki' }).toString(),
      jwk: { kty: 'EC', crv: 'P-256', x, y, kid, alg: 'ES256', use: 'sig' } satisfies PublicJwk,
    };
  }

  get enabled() {
    return this.key !== null;
  }

  /** The JSON Web Key Set the gateway verifies assistant tokens with. Empty when the assistant is off. */
  jwks(): { keys: PublicJwk[] } {
    return { keys: this.key ? [this.key.jwk] : [] };
  }

  sign(c: Pick<AssistantClaims, 'sub' | 'sid' | 'tid' | 'email' | 'name'>) {
    if (!this.key) throw new ServiceUnavailableException({ code: 'ASSISTANT_DISABLED', message: 'The assistant is not available right now.' });
    const token = this.jwt.sign(
      { sid: c.sid, tid: c.tid, email: c.email, name: c.name, typ: 'assistant' },
      { privateKey: this.key.privatePem, algorithm: 'ES256', keyid: this.key.jwk.kid, subject: c.sub, issuer: this.issuer, audience: this.audience, expiresIn: this.ttl },
    );
    return { token, expiresIn: this.ttl };
  }

  /** Only ES256 with our own public key: an HS256 token, or one signed by anyone else, never passes here. */
  verify(token: string): AssistantClaims | null {
    if (!this.key) return null;
    try {
      const c = this.jwt.verify<AssistantClaims>(token, { publicKey: this.key.publicPem, algorithms: ['ES256'], issuer: this.issuer, audience: this.audience });
      return c.typ === 'assistant' && typeof c.sid === 'string' && typeof c.tid === 'string' ? c : null;
    } catch {
      return null;
    }
  }
}
