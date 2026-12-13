import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.js';

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  /** Google runs this mailbox (Gmail or Google Workspace), so it can be trusted to say who owns the address now. */
  authoritative: boolean;
  firstName: string;
  lastName: string;
}

/** The OpenID Connect "authorization code" exchange with Google. Off until both settings are present. */
@Injectable()
export class GoogleOAuth {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;

  constructor(config: ConfigService<Env, true>) {
    this.clientId = config.get('GOOGLE_CLIENT_ID', { infer: true });
    this.clientSecret = config.get('GOOGLE_CLIENT_SECRET', { infer: true });
    this.redirectUri = `${config.get('API_URL', { infer: true }).replace(/\/$/, '')}/api/v1/auth/google/callback`;
  }

  get enabled() {
    return Boolean(this.clientId && this.clientSecret);
  }

  authorizeUrl(state: string, nonce: string) {
    const q = new URLSearchParams({ client_id: this.clientId, redirect_uri: this.redirectUri, response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account' });
    return `${AUTHORIZE}?${q}`;
  }

  /**
   * Swaps the code for Google's ID token and checks it. The token comes straight from Google over TLS in answer to our
   * client secret, so (as OpenID Connect allows) its signature is not checked again; who it is for, who issued it, its
   * age and our nonce are. Returns null when anything is wrong.
   */
  async identify(code: string, nonce: string): Promise<GoogleIdentity | null> {
    let c: Record<string, unknown>;
    try {
      const res = await fetch(TOKEN, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: this.clientId, client_secret: this.clientSecret, redirect_uri: this.redirectUri, grant_type: 'authorization_code' }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const { id_token: idToken } = (await res.json()) as { id_token?: string };
      c = JSON.parse(Buffer.from(idToken!.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    } catch {
      return null;
    }
    const issuer = c['iss'] === 'https://accounts.google.com' || c['iss'] === 'accounts.google.com';
    if (!issuer || c['aud'] !== this.clientId || c['nonce'] !== nonce || Number(c['exp']) * 1000 < Date.now()) return null;
    if (typeof c['sub'] !== 'string' || typeof c['email'] !== 'string') return null;
    const email = c['email'].trim().toLowerCase();
    const name = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
    return {
      sub: c['sub'],
      email,
      emailVerified: c['email_verified'] === true,
      authoritative: email.endsWith('@gmail.com') || typeof c['hd'] === 'string',
      firstName: name(c['given_name']),
      lastName: name(c['family_name']),
    };
  }
}
