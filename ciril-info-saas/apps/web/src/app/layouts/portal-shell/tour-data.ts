import type { TourStep } from '../../design-system/tour/tour-steps';

/** `[data-tour="nav:/path"]` is set on each menu link by the shell. */
export const nav = (path: string) => `[data-tour="nav:${path}"]`;

/** What a new customer is shown. Steps they cannot use (no permission, or hidden on this screen) are left out. */
export const CUSTOMER_TOUR: TourStep[] = [
  { target: nav('/'), title: 'Your dashboard', body: 'Your active services, next renewal, unpaid invoices and open tickets, all in one place.' },
  { target: nav('/hosting'), title: 'Hosting', body: 'Your hosting accounts. Open Manage to work with files, databases, email and SSL, or use Control panel login to sign in to the panel.', permission: 'services:read' },
  { target: nav('/order'), title: 'Order', body: 'Buy hosting, domains and other services here.', permission: 'services:order' },
  { target: nav('/invoices'), title: 'Invoices', body: 'See and pay your invoices.', permission: 'billing:read' },
  { target: nav('/support'), title: 'Support', body: 'Raise a ticket and follow the replies from our team.', permission: 'support:read' },
  { target: '[data-tour="bell"]', title: 'Notifications', body: 'Renewals, payments and replies from our team show up here.' },
  { target: '[data-tour="profile"]', title: 'Your profile', body: 'Open this menu for your password and two-step sign-in, your organisation details, and to take this tour again.' },
  { target: '[data-tour="feedback"]', title: 'Tell us what you think', body: 'Rate your experience or report a problem. It goes straight to our team.' },
];

/** What a new staff member is shown. */
export const ADMIN_TOUR: TourStep[] = [
  { target: nav('/'), title: 'Dashboard', body: 'The state of the business at a glance.' },
  { target: nav('/customers'), title: 'Customers', body: 'Every organisation, with its services, invoices and tickets.', permission: 'tenants:read' },
  { target: nav('/invoices'), title: 'Sales', body: 'Invoices, quotes, coupons, referrals, chargebacks and TDS certificates are in this group.', permission: 'billing:read' },
  { target: nav('/products'), title: 'Catalogue', body: 'Products, plans, domain prices and tax rates. Changes here change what customers can buy.', permission: 'products:read' },
  { target: nav('/support'), title: 'Support inbox', body: 'Customer tickets. Staff are told here when something needs them.', permission: 'support:read' },
  { target: nav('/promotions'), title: 'Website content', body: 'Promotions, testimonials, FAQs and legal pages for the public website.', permission: 'pricing:write' },
  { target: '[data-tour="search"]', title: 'Search', body: 'Jump to any page or find a customer. Press Ctrl K (or ⌘K) from anywhere.' },
  { target: '[data-tour="profile"]', title: 'Your profile', body: 'Your security settings, and Take the tour to see this again.' },
];
