import { Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Post, Query, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { randomToken } from '../../common/security/crypto.js';
import type { Env } from '../../config/env.js';
import { GoogleOAuth } from './google-oauth.js';
import { TokenService } from './token.service.js';
import type { AuthUser, RequestMeta, TenantContext } from './auth.types.js';
import {
  ChangePasswordDto,
  EmailDto,
  ForgotPasswordDto,
  LoginDto,
  MfaCodeDto,
  MfaDisableDto,
  MfaVerifyDto,
  PortalQueryDto,
  RegisterDto,
  ResetPasswordDto,
  TokenDto,
  TourDto,
} from './auth.dto.js';
import { AuthService, type LoginResult } from './auth.service.js';
import { AllowIncompleteAuth, CurrentTenant, CurrentUser, Public, ReqMeta, RequirePortal, RequireTenant } from './decorators.js';
import { AssistantTokenService } from './assistant-token.service.js';
import { PlatformPrisma } from '../../database/prisma-clients.js';
import { SessionService, refreshCookieName } from './session.service.js';

/**
 * Requests that rely on the refresh cookie must carry this header. Browsers do not
 * let cross-site forms set custom headers, so this blocks CSRF in addition to
 * SameSite=Strict cookies and the CORS allow-list.
 */
function requireCsrfHeader(req: Request) {
  if (req.headers['x-requested-with'] !== 'cirilinfo') {
    throw new ForbiddenException({ code: 'CSRF', message: 'Request blocked.' });
  }
}

const accepted = { status: 'ACCEPTED' } as const;
const GOOGLE_COOKIE = 'ci_google';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly assistantTokens: AssistantTokenService,
    private readonly db: PlatformPrisma,
    private readonly google: GoogleOAuth,
    private readonly tokens: TokenService,
    config: ConfigService<Env, true>,
  ) {
    this.portalUrl = config.get('CUSTOMER_PORTAL_URL', { infer: true }).replace(/\/$/, '');
    // Lax, not Strict: it has to come back with the browser when Google sends it here.
    this.googleCookie = { httpOnly: true, sameSite: 'lax', secure: config.get('API_URL', { infer: true }).startsWith('https://'), path: '/api/v1/auth/google' };
  }

  private readonly portalUrl: string;
  private readonly googleCookie: CookieOptions;

  private respond(res: Response, r: LoginResult) {
    if (r.status === 'MFA_REQUIRED') return r;
    this.sessions.setCookie(res, r.portal, r.refreshToken);
    return { status: r.status, accessToken: r.accessToken, expiresIn: r.expiresIn, next: r.next };
  }

  @Public()
  @Post('register')
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a customer account and organisation; sends a verification email' })
  async register(@Body() dto: RegisterDto, @ReqMeta() meta: RequestMeta) {
    if ((await this.auth.register(dto, meta)) === 'CREATED') return { status: 'CREATED', message: 'Your account is ready.' };
    return { ...accepted, message: 'Check your email to verify your address and finish signing up.' };
  }

  /** Which extra ways of signing in are switched on. */
  @Public()
  @Get('providers')
  providers() {
    return { google: this.google.enabled };
  }

  @Public()
  @Get('google/start')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sends the browser to Google; it comes back to google/callback' })
  googleStart(@Query('returnUrl') returnUrl: unknown, @Res() res: Response) {
    if (!this.google.enabled) throw new NotFoundException({ code: 'GOOGLE_OFF', message: 'Signing in with Google is not available.' });
    const state = randomToken();
    const nonce = randomToken();
    res.cookie(GOOGLE_COOKIE, this.tokens.signGoogle('gstate', { state, nonce, returnUrl: typeof returnUrl === 'string' ? returnUrl : '' }), { ...this.googleCookie, maxAge: 600_000 });
    res.redirect(this.google.authorizeUrl(state, nonce));
  }

  /** Always answers with a redirect into the customer portal; anything sensitive travels after "#", which is not sent to servers. */
  @Public()
  @Get('google/callback')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async googleCallback(@Query('code') code: unknown, @Query('state') state: unknown, @Query('error') error: unknown, @Req() req: Request, @ReqMeta() meta: RequestMeta, @Res() res: Response) {
    const cookie = (req.cookies as Record<string, string | undefined>)[GOOGLE_COOKIE];
    res.clearCookie(GOOGLE_COOKIE, this.googleCookie);
    res.setHeader('Cache-Control', 'no-store');
    const login = `${this.portalUrl}/login`;
    const started = cookie ? this.tokens.verifyGoogle<{ state: string; nonce: string; returnUrl: string }>('gstate', cookie) : null;
    if (typeof error === 'string') return res.redirect(`${login}?google=cancelled`);
    if (!this.google.enabled || !started || started.state !== state || typeof code !== 'string') return res.redirect(`${login}?google=failed`);
    const who = await this.google.identify(code, started.nonce);
    if (!who) return res.redirect(`${login}?google=failed`);

    const outcome = await this.auth.googleSignIn(who, meta);
    if ('refused' in outcome) return res.redirect(`${login}?google=${outcome.refused}`);
    if ('signup' in outcome) return res.redirect(`${this.portalUrl}/register#google=${outcome.signup}`);
    const r = outcome.result;
    if (r.status === 'MFA_REQUIRED') return res.redirect(`${login}#mfa=${r.mfaToken}`);
    this.sessions.setCookie(res, r.portal, r.refreshToken);
    return res.redirect(this.safeReturn(started.returnUrl));
  }

  /** A path inside the customer portal's own site, never another website. */
  private safeReturn(returnUrl: string) {
    if (!/^\/(?![\/\\])[^\\]*$/.test(returnUrl)) return this.portalUrl;
    return new URL(returnUrl, this.portalUrl).href;
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyEmail(@Body() dto: TokenDto, @ReqMeta() meta: RequestMeta) {
    await this.auth.verifyEmail(dto.token, meta);
    return { status: 'VERIFIED' };
  }

  @Public()
  @Post('resend-verification')
  @HttpCode(202)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async resend(@Body() dto: EmailDto) {
    await this.auth.resendVerification(dto.email);
    return { ...accepted, message: 'If that account needs verifying, we have sent a new link.' };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Password sign-in. Returns an access token, or MFA_REQUIRED with a challenge token' })
  async login(@Body() dto: LoginDto, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.login(dto.email, dto.password, dto.portal, meta));
  }

  @Public()
  @Post('mfa/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Second step of sign-in: TOTP code or a recovery code' })
  async mfaVerify(@Body() dto: MfaVerifyDto, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.completeMfaLogin(dto.mfaToken, dto.code, dto.recoveryCode, meta));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotate the refresh cookie and issue a new access token' })
  async refresh(@Query() q: PortalQueryDto, @Req() req: Request, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    requireCsrfHeader(req);
    const cookies = req.cookies as Record<string, string | undefined>;
    try {
      const r = await this.auth.refresh(cookies[refreshCookieName(q.portal)], q.portal, meta);
      this.sessions.setCookie(res, q.portal, r.refreshToken);
      return { accessToken: r.accessToken, expiresIn: r.expiresIn };
    } catch (err) {
      if ((err as { status?: number }).status === 401) this.sessions.clearCookie(res, q.portal);
      throw err;
    }
  }

  @AllowIncompleteAuth()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: AuthUser, @Req() req: Request, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    requireCsrfHeader(req);
    await this.auth.logout(user, meta);
    this.sessions.clearCookie(res, user.portal);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async forgot(@Body() dto: ForgotPasswordDto, @ReqMeta() meta: RequestMeta) {
    await this.auth.forgotPassword(dto.email, dto.portal, meta);
    return { ...accepted, message: 'If an account exists for that email, we have sent a reset link. It expires in 1 hour.' };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async reset(@Body() dto: ResetPasswordDto, @ReqMeta() meta: RequestMeta) {
    await this.auth.resetPassword(dto.token, dto.password, meta);
    return { status: 'PASSWORD_RESET', message: 'Your password has been changed. Sign in with your new password.' };
  }

  @AllowIncompleteAuth()
  @Post('password')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Change password (signs out all other sessions)' })
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.changePassword(user, dto.currentPassword, dto.newPassword, meta);
  }

  @AllowIncompleteAuth()
  @Post('mfa/setup')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start two-step verification setup (returns secret and otpauth URL for a QR code)' })
  mfaSetup(@CurrentUser() user: AuthUser) {
    return this.auth.mfaSetup(user);
  }

  @AllowIncompleteAuth()
  @Post('mfa/enable')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Confirm setup with a code; returns one-time recovery codes' })
  mfaEnable(@CurrentUser() user: AuthUser, @Body() dto: MfaCodeDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.mfaEnable(user, dto.code, meta);
  }

  @Post('mfa/disable')
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async mfaDisable(@CurrentUser() user: AuthUser, @Body() dto: MfaDisableDto, @ReqMeta() meta: RequestMeta) {
    await this.auth.mfaDisable(user, dto.code, dto.recoveryCode, meta);
  }

  /**
   * A short-lived ES256 token for the AI assistant in the customer portal, for the organisation being viewed. The
   * assistant's gateway checks it against /.well-known/jwks.json and uses it to call this API for the customer, with
   * reads only plus the few actions marked @AssistantAllowed. An assistant token cannot get another one.
   */
  @RequirePortal('customer')
  @RequireTenant()
  @Post('assistant-token')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Token for the AI assistant to act for the signed-in customer (customer portal)' })
  async assistantToken(@CurrentUser() user: AuthUser, @CurrentTenant() tenant: TenantContext) {
    const u = await this.db.user.findUniqueOrThrow({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    return this.assistantTokens.sign({ sub: user.id, sid: user.sessionId, tid: tenant.tenantId, email: user.email, name: `${u.firstName} ${u.lastName}`.trim() });
  }

  @AllowIncompleteAuth()
  @Get('me')
  @ApiOperation({ summary: 'Current user, session state, platform role or organisation memberships' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  @Post('me/tours')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Record that the signed-in user has finished or skipped a guided tour' })
  markTourSeen(@CurrentUser() user: AuthUser, @Body() dto: TourDto) {
    return this.auth.markTourSeen(user, dto.tour);
  }
}
