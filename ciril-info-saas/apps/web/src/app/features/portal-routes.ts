import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import type { Routes } from '@angular/router';
import { authInterceptor } from '../core/auth/auth.interceptor';
import { redirectIfSignedIn, redirectIfSignedInKeepPlan, requireAnySession, requirePermission, requireSession } from '../core/auth/auth.guards';
import { PORTAL, PORTAL_BASE, type Portal } from '../core/auth/auth.models';
import { AuthService } from '../core/auth/auth.service';
import type { NavSection } from '../layouts/portal-shell/portal-shell';
import { AdminAnnouncementsApi } from './admin/admin-announcements.api';
import { AdminFeedbackApi } from './admin/admin-feedback.api';
import { AdminPromotionsApi } from './admin/admin-promotions.api';
import { AdminContentApi } from './admin/admin-content.api';
import { AdminBillingApi } from './admin/admin-billing.api';
import { AdminDomainsApi } from './admin/admin-domains.api';
import { AdminLaunchApi } from './admin/admin-launch.api';
import { AdminHostingApi } from './admin/admin-hosting.api';
import { AdminKbApi } from './admin/admin-kb.api';
import { AdminOpsApi } from './admin/admin-ops.api';
import { AdminReferralsApi } from './admin/admin-referrals.api';
import { AdminSalesApi } from './admin/admin-sales.api';
import { AnnouncementsApi } from './customer/announcements.api';
import { FeedbackApi } from './customer/feedback.api';
import { BillingApi } from './customer/billing.api';
import { DomainsApi } from './customer/domains.api';
import { HostingApi } from './customer/hosting.api';
import { AdminSupportApi, SupportApi } from './support/support.models';
import { NotificationsApi } from './customer/notifications.api';
import { OrganisationApi } from './customer/organisation.api';
import { QuotesApi } from './customer/quotes.api';
import { ReportsApi } from './customer/reports.api';
import { ReferralsApi } from './customer/referrals.api';

// Navigation groups follow the portal design reference (Overview, My services, Billing, Help, Account; and for staff
// Overview, Sales, Catalogue, Operations, Website content, Administration).
export const CUSTOMER_NAV: NavSection[] = [
  { label: 'Overview', items: [{ path: '/', label: 'Dashboard', icon: 'home', exact: true }] },
  {
    label: 'My services',
    items: [
      { path: '/services', label: 'Services', icon: 'layers', permission: 'services:read' },
      { path: '/hosting', label: 'Hosting', icon: 'server', permission: 'services:read' },
      { path: '/domains', label: 'Domains', icon: 'globe', permission: 'services:read' },
      { path: '/order', label: 'Order', icon: 'plus', permission: 'services:order' },
    ],
  },
  {
    label: 'Billing',
    items: [
      { path: '/invoices', label: 'Invoices', icon: 'file', permission: 'billing:read' },
      { path: '/quotes', label: 'Quotes', icon: 'tag', permission: 'billing:read' },
      { path: '/reports', label: 'Reports', icon: 'activity', permission: 'billing:read' },
      { path: '/referrals', label: 'Refer and earn', icon: 'users', permission: 'billing:read' },
    ],
  },
  {
    label: 'Help',
    items: [
      { path: '/support', label: 'Support', icon: 'life-buoy', permission: 'support:read' },
      { path: '/announcements', label: 'Announcements', icon: 'info' },
      { path: '/notifications', label: 'Notifications', icon: 'bell' },
    ],
  },
  {
    label: 'Account',
    items: [
      { path: '/organisation', label: 'Organisation', icon: 'building', permission: 'account:read' },
      { path: '/team', label: 'Team', icon: 'users', permission: 'members:read' },
      { path: '/security', label: 'Security', icon: 'shield' },
    ],
  },
];

export const ADMIN_NAV: NavSection[] = [
  {
    label: 'Overview',
    items: [
      { path: '/', label: 'Dashboard', icon: 'grid', exact: true },
      { path: '/readiness', label: 'Launch checklist', icon: 'rocket', permission: 'settings:read' },
    ],
  },
  {
    label: 'Sales',
    items: [
      { path: '/customers', label: 'Customers', icon: 'users', permission: 'tenants:read' },
      { path: '/subscriptions', label: 'Subscriptions', icon: 'refresh', permission: 'subscriptions:read' },
      { path: '/invoices', label: 'Invoices', icon: 'file', permission: 'billing:read' },
      { path: '/quotes', label: 'Quotes', icon: 'tag', permission: 'billing:read' },
      { path: '/coupons', label: 'Coupons', icon: 'percent', permission: 'products:read' },
      { path: '/referrals', label: 'Referrals', icon: 'users', permission: 'billing:read' },
      { path: '/chargebacks', label: 'Chargebacks', icon: 'swap', permission: 'billing:read' },
      { path: '/tds', label: 'TDS certificates', icon: 'receipt', permission: 'billing:read' },
    ],
  },
  {
    label: 'Catalogue',
    items: [
      { path: '/products', label: 'Products & Pricing', icon: 'layers', permission: 'products:read' },
      { path: '/domain-prices', label: 'Domain prices', icon: 'globe', permission: 'domains:read' },
      { path: '/tax', label: 'Tax rates', icon: 'percent', permission: 'billing:read' },
    ],
  },
  {
    label: 'Operations',
    items: [
      { path: '/hosting', label: 'Hosting', icon: 'server', permission: 'hosting:read' },
      { path: '/hosting-servers', label: 'Hosting servers', icon: 'cpu', permission: 'hosting:read' },
      { path: '/domains', label: 'Domains', icon: 'link', permission: 'domains:read' },
      { path: '/support', label: 'Support inbox', icon: 'inbox', permission: 'support:read' },
      { path: '/inquiries', label: 'Enquiries', icon: 'mail', permission: 'inquiries:read' },
      { path: '/feedback', label: 'Feedback', icon: 'star', permission: 'support:read' },
      { path: '/announcements', label: 'Announcements', icon: 'info', permission: 'content:read' },
      { path: '/claims', label: 'Website claims', icon: 'check-circle', permission: 'content:read' },
    ],
  },
  {
    label: 'Website content',
    items: [
      { path: '/projects', label: 'Projects', icon: 'palette', permission: 'content:read' },
      { path: '/promotions', label: 'Promotions', icon: 'tag', permission: 'pricing:write' },
      { path: '/testimonials', label: 'Testimonials', icon: 'star', permission: 'content:read' },
      { path: '/faqs', label: 'FAQs', icon: 'info', permission: 'content:read' },
      { path: '/help-centre', label: 'Help centre', icon: 'file', permission: 'kb:write' },
      { path: '/legal', label: 'Legal pages', icon: 'lock', permission: 'content:read' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { path: '/company', label: 'Company profile', icon: 'building', permission: 'content:read' },
      { path: '/staff', label: 'Staff', icon: 'user', permission: 'users:read' },
      { path: '/audit', label: 'Audit log', icon: 'activity', permission: 'audit:read' },
      { path: '/security', label: 'Security', icon: 'shield' },
    ],
  },
];

/** Providers that give each portal its own session, HttpClient and interceptor. */
function portalProviders(portal: Portal, base: string) {
  return [
    { provide: PORTAL, useValue: portal },
    { provide: PORTAL_BASE, useValue: base },
    AuthService,
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
  ];
}

const authPages = (portal: Portal): Routes => [
  { path: 'login', title: portal === 'admin' ? 'Admin Sign In · Ciril Info' : 'Sign In · Ciril Info', canActivate: [redirectIfSignedIn], loadComponent: () => import('./auth/login.page').then((m) => m.LoginPage) },
  { path: 'forgot-password', title: 'Reset Password · Ciril Info', loadComponent: () => import('./auth/forgot-password.page').then((m) => m.ForgotPasswordPage) },
  { path: 'reset-password', title: 'Choose a New Password · Ciril Info', loadComponent: () => import('./auth/new-password.page').then((m) => m.NewPasswordPage) },
  { path: 'change-password', title: 'Change Password · Ciril Info', canActivate: [requireAnySession], loadComponent: () => import('./auth/change-password.page').then((m) => m.ChangePasswordPage) },
  { path: 'security/two-step', title: 'Two-Step Verification · Ciril Info', canActivate: [requireAnySession], loadComponent: () => import('./auth/two-step-setup.page').then((m) => m.TwoStepSetupPage) },
];

export function customerRoutes(base: string): Routes {
  return [
    {
      path: '',
      providers: [...portalProviders('customer', base), OrganisationApi, BillingApi, QuotesApi, SupportApi, NotificationsApi, HostingApi, DomainsApi, AnnouncementsApi, FeedbackApi, ReportsApi, ReferralsApi],
      children: [
        ...authPages('customer'),
        { path: 'register', title: 'Create Account · Ciril Info', canActivate: [redirectIfSignedInKeepPlan], loadComponent: () => import('./auth/register.page').then((m) => m.RegisterPage) },
        { path: 'verify-email', title: 'Verify Email · Ciril Info', loadComponent: () => import('./auth/verify-email.page').then((m) => m.VerifyEmailPage) },
        { path: 'invitations/accept', title: 'Accept Invitation · Ciril Info', loadComponent: () => import('./auth/accept-invitation.page').then((m) => m.AcceptInvitationPage) },
        {
          path: '',
          canActivate: [requireSession],
          loadComponent: () => import('../layouts/portal-shell/portal-shell').then((m) => m.PortalShell),
          data: { nav: CUSTOMER_NAV, title: 'Client area' },
          children: [
            { path: '', title: 'Dashboard · Ciril Info', loadComponent: () => import('./customer/overview.page').then((m) => m.CustomerOverviewPage) },
            { path: 'hosting', title: 'Hosting · Ciril Info', canActivate: [requirePermission('services:read')], loadComponent: () => import('./customer/hosting.page').then((m) => m.HostingPage) },
            { path: 'hosting/:id', title: 'Manage hosting · Ciril Info', canActivate: [requirePermission('services:read')], loadComponent: () => import('./customer/hosting-manage.page').then((m) => m.HostingManagePage) },
            { path: 'domains', title: 'Domains · Ciril Info', canActivate: [requirePermission('services:read')], loadComponent: () => import('./customer/domains.page').then((m) => m.DomainsPage) },
            { path: 'domains/:id/dns', title: 'DNS records · Ciril Info', canActivate: [requirePermission('services:read')], loadComponent: () => import('./customer/dns.page').then((m) => m.DnsPage) },
            { path: 'announcements', title: 'Announcements · Ciril Info', loadComponent: () => import('./customer/announcements.page').then((m) => m.CustomerAnnouncementsPage) },
            { path: 'notifications', title: 'Notifications · Ciril Info', loadComponent: () => import('./customer/notifications.page').then((m) => m.NotificationsPage) },
            { path: 'order', title: 'Order · Ciril Info', canActivate: [requirePermission('services:order')], loadComponent: () => import('./customer/order.page').then((m) => m.OrderPage) },
            { path: 'services', title: 'Services · Ciril Info', canActivate: [requirePermission('services:read')], loadComponent: () => import('./customer/subscriptions.page').then((m) => m.SubscriptionsPage) },
            { path: 'invoices', title: 'Invoices · Ciril Info', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./customer/invoices.page').then((m) => m.InvoicesPage) },
            { path: 'quotes', title: 'Quotes · Ciril Info', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./customer/quotes.page').then((m) => m.QuotesPage) },
            { path: 'reports', title: 'Reports · Ciril Info', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./customer/reports.page').then((m) => m.CustomerReportsPage) },
            { path: 'referrals', title: 'Refer and earn · Ciril Info', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./customer/referrals.page').then((m) => m.CustomerReferralsPage) },
            { path: 'quotes/:id', title: 'Quote · Ciril Info', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./customer/quote-detail.page').then((m) => m.QuoteDetailPage) },
            { path: 'credit-notes/:id', title: 'Credit note · Ciril Info', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./customer/credit-note.page').then((m) => m.CreditNotePage) },
            { path: 'invoices/:id', title: 'Invoice · Ciril Info', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./customer/invoice-detail.page').then((m) => m.InvoiceDetailPage) },
            { path: 'support', title: 'Support · Ciril Info', canActivate: [requirePermission('support:read')], loadComponent: () => import('./support/customer-tickets.page').then((m) => m.CustomerTicketsPage) },
            { path: 'support/:id', title: 'Ticket · Ciril Info', canActivate: [requirePermission('support:read')], loadComponent: () => import('./support/customer-ticket.page').then((m) => m.CustomerTicketPage) },
            { path: 'organisation', title: 'Organisation · Ciril Info', canActivate: [requirePermission('account:read')], loadComponent: () => import('./customer/organisation-settings.page').then((m) => m.OrganisationSettingsPage) },
            { path: 'team', title: 'Team · Ciril Info', canActivate: [requirePermission('members:read')], loadComponent: () => import('./customer/team.page').then((m) => m.TeamPage) },
            { path: 'security', title: 'Security · Ciril Info', loadComponent: () => import('./account/security-settings.page').then((m) => m.SecuritySettingsPage) },
          ],
        },
      ],
    },
  ];
}

export function adminRoutes(base: string): Routes {
  return [
    {
      path: '',
      providers: [...portalProviders('admin', base), AdminContentApi, AdminOpsApi, AdminSupportApi, AdminBillingApi, AdminHostingApi, AdminDomainsApi, AdminLaunchApi, AdminKbApi, AdminSalesApi, AdminAnnouncementsApi, AdminPromotionsApi, AdminFeedbackApi, AdminReferralsApi, NotificationsApi],
      children: [
        ...authPages('admin'),
        { path: 'setup-account', title: 'Set Up Account · Ciril Info Admin', data: { mode: 'setup' }, loadComponent: () => import('./auth/new-password.page').then((m) => m.NewPasswordPage) },
        {
          path: '',
          canActivate: [requireSession],
          loadComponent: () => import('../layouts/portal-shell/portal-shell').then((m) => m.PortalShell),
          data: { nav: ADMIN_NAV, title: 'Admin' },
          children: [
            { path: '', title: 'Dashboard · Ciril Info Admin', loadComponent: () => import('./admin/admin-overview.page').then((m) => m.AdminOverviewPage) },
            { path: 'products', title: 'Products & Pricing · Ciril Info Admin', canActivate: [requirePermission('products:read')], loadComponent: () => import('./admin/content/products.page').then((m) => m.ProductsPage) },
            { path: 'projects', title: 'Projects · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/projects.page').then((m) => m.ProjectsPage) },
            { path: 'feedback', title: 'Feedback · Ciril Info Admin', canActivate: [requirePermission('support:read')], loadComponent: () => import('./admin/content/feedback.page').then((m) => m.FeedbackPage) },
            { path: 'promotions', title: 'Promotions · Ciril Info Admin', canActivate: [requirePermission('pricing:write')], loadComponent: () => import('./admin/content/promotions.page').then((m) => m.PromotionsPage) },
            { path: 'testimonials', title: 'Testimonials · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/testimonials.page').then((m) => m.TestimonialsPage) },
            { path: 'faqs', title: 'FAQs · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/faqs.page').then((m) => m.FaqsPage) },
            { path: 'help-centre', title: 'Help centre · Ciril Info Admin', canActivate: [requirePermission('kb:write')], loadComponent: () => import('./admin/content/help-centre.page').then((m) => m.HelpCentrePage) },
            { path: 'legal', title: 'Legal pages · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/legal-list.page').then((m) => m.LegalListPage) },
            { path: 'legal/:slug', title: 'Legal page · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/legal-edit.page').then((m) => m.LegalEditPage) },
            { path: 'claims', title: 'Website claims · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/claims.page').then((m) => m.ClaimsPage) },
            { path: 'company', title: 'Company profile · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/company.page').then((m) => m.CompanyPage) },
            { path: 'inquiries', title: 'Enquiries · Ciril Info Admin', canActivate: [requirePermission('inquiries:read')], loadComponent: () => import('./admin/content/inquiries.page').then((m) => m.InquiriesPage) },
            { path: 'announcements', title: 'Announcements · Ciril Info Admin', canActivate: [requirePermission('content:read')], loadComponent: () => import('./admin/content/announcements.page').then((m) => m.AnnouncementsPage) },
            { path: 'notifications', title: 'Notifications · Ciril Info Admin', loadComponent: () => import('./customer/notifications.page').then((m) => m.NotificationsPage) },
            { path: 'hosting-servers', title: 'Hosting servers · Ciril Info Admin', canActivate: [requirePermission('hosting:read')], loadComponent: () => import('./admin/hosting/servers.page').then((m) => m.AdminServersPage) },
            { path: 'hosting', title: 'Hosting · Ciril Info Admin', canActivate: [requirePermission('hosting:read')], loadComponent: () => import('./admin/hosting/hosting.page').then((m) => m.AdminHostingPage) },
            { path: 'chargebacks', title: 'Chargebacks · Ciril Info Admin', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./admin/billing/chargebacks.page').then((m) => m.AdminChargebacksPage) },
            { path: 'tds', title: 'TDS certificates · Ciril Info Admin', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./admin/billing/tds.page').then((m) => m.AdminTdsPage) },
            { path: 'invoices', title: 'Invoices · Ciril Info Admin', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./admin/billing/invoices.page').then((m) => m.AdminInvoicesPage) },
            { path: 'quotes', title: 'Quotes · Ciril Info Admin', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./admin/billing/quotes.page').then((m) => m.AdminQuotesPage) },
            { path: 'quotes/new', title: 'New quote · Ciril Info Admin', canActivate: [requirePermission('billing:write')], loadComponent: () => import('./admin/billing/quote-edit.page').then((m) => m.AdminQuoteEditPage) },
            { path: 'quotes/:id', title: 'Quote · Ciril Info Admin', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./admin/billing/quote-edit.page').then((m) => m.AdminQuoteEditPage) },
            { path: 'domains', title: 'Domains · Ciril Info Admin', canActivate: [requirePermission('domains:read')], loadComponent: () => import('./admin/domains/registrations.page').then((m) => m.AdminRegistrationsPage) },
            { path: 'tax', title: 'Tax rates · Ciril Info Admin', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./admin/settings/tax-rates.page').then((m) => m.AdminTaxRatesPage) },
            { path: 'readiness', title: 'Launch checklist · Ciril Info Admin', canActivate: [requirePermission('settings:read')], loadComponent: () => import('./admin/settings/readiness.page').then((m) => m.AdminReadinessPage) },
            { path: 'domain-prices', title: 'Domain prices · Ciril Info Admin', canActivate: [requirePermission('domains:read')], loadComponent: () => import('./admin/domains/tld-prices.page').then((m) => m.AdminTldPricesPage) },
            { path: 'referrals', title: 'Referrals · Ciril Info Admin', canActivate: [requirePermission('billing:read')], loadComponent: () => import('./admin/billing/referrals.page').then((m) => m.AdminReferralsPage) },
            { path: 'coupons', title: 'Coupons · Ciril Info Admin', canActivate: [requirePermission('products:read')], loadComponent: () => import('./admin/billing/coupons.page').then((m) => m.AdminCouponsPage) },
            { path: 'subscriptions', title: 'Subscriptions · Ciril Info Admin', canActivate: [requirePermission('subscriptions:read')], loadComponent: () => import('./admin/billing/subscriptions.page').then((m) => m.AdminSubscriptionsPage) },
            { path: 'support', title: 'Support inbox · Ciril Info Admin', canActivate: [requirePermission('support:read')], loadComponent: () => import('./support/admin-tickets.page').then((m) => m.AdminTicketsPage) },
            { path: 'support/:id', title: 'Ticket · Ciril Info Admin', canActivate: [requirePermission('support:read')], loadComponent: () => import('./support/admin-ticket.page').then((m) => m.AdminTicketPage) },
            { path: 'customers', title: 'Customers · Ciril Info Admin', canActivate: [requirePermission('tenants:read')], loadComponent: () => import('./admin/ops/customers.page').then((m) => m.CustomersPage) },
            { path: 'staff', title: 'Staff · Ciril Info Admin', canActivate: [requirePermission('users:read')], loadComponent: () => import('./admin/ops/staff.page').then((m) => m.StaffPage) },
            { path: 'audit', title: 'Audit log · Ciril Info Admin', canActivate: [requirePermission('audit:read')], loadComponent: () => import('./admin/ops/audit.page').then((m) => m.AuditPage) },
            { path: 'security', title: 'Security · Ciril Info Admin', loadComponent: () => import('./account/security-settings.page').then((m) => m.SecuritySettingsPage) },
          ],
        },
      ],
    },
  ];
}
