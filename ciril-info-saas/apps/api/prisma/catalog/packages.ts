/**
 * Ciril Info's packages and prices, agreed with the business on 2026-12-04 against Indian market research
 * (and, for Website Design, the USA, Canada and Australia). Tax is added at invoice. The setup script
 * (setup.ts) publishes them; afterwards every change is made in the admin portal, not here.
 *
 * Feature labels repeat across a product's plans so the comparison table lines up row by row. A value of
 * 'true' shows as a tick. Only claims the team delivers go here.
 */

export type Currency = 'INR' | 'USD' | 'CAD' | 'AUD';
export type Cycle = 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'BIENNIAL' | 'TRIENNIAL' | 'ONE_TIME';
/** INR is always set; overseas prices are optional and go live only when asked for (see setup.ts). */
export type Money = { INR: number } & Partial<Record<Exclude<Currency, 'INR'>, number>>;

export interface Pkg {
  slug: string;
  name: string;
  description: string;
  featured?: boolean;
  /** First-term price per billing cycle. Renewal is charged at the same price. */
  prices: Partial<Record<Cycle, Money>>;
  features: { label: string; value?: string; highlight?: boolean }[];
  /** Hosting only: provisioning limits and the FASTPANEL limit template the account is created with. */
  limits?: Record<string, number>;
  panelPackage?: string;
}

export interface CatalogEntry {
  tagline: string;
  description: string;
  plans: Pkg[];
}

const yearly = (perMonth: number) => ({ INR: perMonth * 12 });

export const CATALOG: Record<string, CatalogEntry> = {
  'website-design': {
    tagline: 'Website design and build, priced as one fixed payment',
    description:
      'A professionally designed, responsive website built for your business. One-time price for design and build; hosting and domain are separate. Need something different? Ask us for a quote.',
    plans: [
      {
        slug: 'landing-page',
        name: 'Landing Page',
        description: 'One focused page for a campaign, launch or lead capture.',
        prices: { ONE_TIME: { INR: 9999, USD: 399, CAD: 549, AUD: 599 } },
        features: [
          { label: 'Pages', value: '1' },
          { label: 'Responsive design', value: 'true' },
          { label: 'Contact or enquiry form', value: 'true' },
          { label: 'On-page SEO', value: 'Basic' },
          { label: 'Revision rounds', value: '1' },
          { label: 'Delivery', value: 'About 7 working days' },
        ],
      },
      {
        slug: 'business-website',
        name: 'Business Website',
        description: 'A complete website for a small business, which you can edit yourself.',
        featured: true,
        prices: { ONE_TIME: { INR: 24999, USD: 999, CAD: 1349, AUD: 1499 } },
        features: [
          { label: 'Pages', value: 'Up to 5', highlight: true },
          { label: 'Responsive design', value: 'true' },
          { label: 'Contact or enquiry form', value: 'true' },
          { label: 'WordPress, edit your content yourself', value: 'true' },
          { label: 'On-page SEO', value: 'Standard' },
          { label: 'Revision rounds', value: '2' },
          { label: 'Delivery', value: 'About 14 working days' },
        ],
      },
      {
        slug: 'professional-website',
        name: 'Professional Website',
        description: 'A larger site with a custom design, a blog and analytics.',
        prices: { ONE_TIME: { INR: 49999, USD: 1999, CAD: 2699, AUD: 2999 } },
        features: [
          { label: 'Pages', value: 'Up to 12', highlight: true },
          { label: 'Responsive design', value: 'true' },
          { label: 'Contact or enquiry form', value: 'true' },
          { label: 'WordPress, edit your content yourself', value: 'true' },
          { label: 'Custom design built around your brand', value: 'true' },
          { label: 'Blog', value: 'true' },
          { label: 'Speed optimisation', value: 'true' },
          { label: 'Google Analytics and Search Console setup', value: 'true' },
          { label: 'On-page SEO', value: 'Advanced' },
          { label: 'Revision rounds', value: '3' },
          { label: 'Delivery', value: 'About 21 working days' },
        ],
      },
      {
        slug: 'ecommerce-store',
        name: 'E-commerce Store',
        description: 'An online store with cart, checkout and payments.',
        prices: { ONE_TIME: { INR: 74999, USD: 2999, CAD: 3999, AUD: 4499 } },
        features: [
          { label: 'Pages', value: 'Up to 12' },
          { label: 'Products added for you', value: 'Up to 50', highlight: true },
          { label: 'Responsive design', value: 'true' },
          { label: 'Contact or enquiry form', value: 'true' },
          { label: 'WordPress, edit your content yourself', value: 'true' },
          { label: 'Custom design built around your brand', value: 'true' },
          { label: 'Blog', value: 'true' },
          { label: 'Cart, checkout and payment gateway setup', value: 'true' },
          { label: 'Shipping and tax settings', value: 'true' },
          { label: 'Speed optimisation', value: 'true' },
          { label: 'Google Analytics and Search Console setup', value: 'true' },
          { label: 'On-page SEO', value: 'Advanced' },
          { label: 'Revision rounds', value: '3' },
          { label: 'Delivery', value: 'About 30 working days' },
        ],
      },
    ],
  },

  'wordpress-hosting': {
    tagline: 'Hosting set up for WordPress, with WordPress installed for you',
    description: 'WordPress hosting on our servers. We install WordPress for you once your hosting is active, and you manage everything from your control panel. The renewal price is the same as the first term.',
    plans: [
      {
        slug: 'wp-starter',
        name: 'WP Starter',
        description: 'One WordPress website.',
        prices: { YEARLY: yearly(149), BIENNIAL: { INR: 139 * 24 }, TRIENNIAL: { INR: 129 * 36 } },
        limits: { disk_gb: 10, websites: 1 },
        panelPackage: 'Starter',
        features: [
          { label: 'Websites', value: '1', highlight: true },
          { label: 'Storage', value: '10 GB' },
          { label: 'WordPress installed for you', value: 'true' },
          { label: 'Control panel access', value: 'true' },
        ],
      },
      {
        slug: 'wp-business',
        name: 'WP Business',
        description: 'Up to 10 WordPress websites.',
        featured: true,
        prices: { YEARLY: yearly(249), BIENNIAL: { INR: 239 * 24 }, TRIENNIAL: { INR: 229 * 36 } },
        limits: { disk_gb: 30, websites: 10 },
        panelPackage: 'Premium',
        features: [
          { label: 'Websites', value: '10', highlight: true },
          { label: 'Storage', value: '30 GB' },
          { label: 'WordPress installed for you', value: 'true' },
          { label: 'Control panel access', value: 'true' },
        ],
      },
      {
        slug: 'wp-pro',
        name: 'WP Pro',
        description: 'Up to 50 WordPress websites.',
        prices: { YEARLY: yearly(449), BIENNIAL: { INR: 429 * 24 }, TRIENNIAL: { INR: 409 * 36 } },
        limits: { disk_gb: 75, websites: 50 },
        panelPackage: 'Business',
        features: [
          { label: 'Websites', value: '50', highlight: true },
          { label: 'Storage', value: '75 GB' },
          { label: 'WordPress installed for you', value: 'true' },
          { label: 'Control panel access', value: 'true' },
        ],
      },
    ],
  },

  'business-email': {
    tagline: 'Professional email addresses on your own domain',
    description: 'Mailboxes on your domain (you@yourbusiness.com), set up by our team within one working day of payment. Use them in any email app or webmail.',
    plans: [
      {
        slug: 'email-starter',
        name: 'Email Starter',
        description: 'One mailbox for a sole trader or freelancer.',
        prices: { YEARLY: { INR: 828 } },
        features: [
          { label: 'Mailboxes', value: '1', highlight: true },
          { label: 'Storage per mailbox', value: '5 GB' },
          { label: 'Webmail and email apps', value: 'true' },
          { label: 'Set up for you', value: 'Within 1 working day' },
        ],
      },
      {
        slug: 'email-team',
        name: 'Email Team',
        description: 'Five mailboxes for a small team.',
        featured: true,
        prices: { YEARLY: { INR: 3588 } },
        features: [
          { label: 'Mailboxes', value: '5', highlight: true },
          { label: 'Storage per mailbox', value: '10 GB' },
          { label: 'Webmail and email apps', value: 'true' },
          { label: 'Set up for you', value: 'Within 1 working day' },
        ],
      },
      {
        slug: 'email-business',
        name: 'Email Business',
        description: 'Fifteen mailboxes for a growing business.',
        prices: { YEARLY: { INR: 9588 } },
        features: [
          { label: 'Mailboxes', value: '15', highlight: true },
          { label: 'Storage per mailbox', value: '25 GB' },
          { label: 'Webmail and email apps', value: 'true' },
          { label: 'Set up for you', value: 'Within 1 working day' },
        ],
      },
    ],
  },

  'website-development': {
    tagline: 'Prepaid hours for custom development work',
    description: 'Custom features, integrations and fixes, delivered from a prepaid block of developer hours. We agree the scope with you before work starts. For a full project, ask us for a quote.',
    plans: [
      {
        slug: 'dev-10-hours',
        name: '10 Hours',
        description: 'Small features, fixes and integrations.',
        prices: { ONE_TIME: { INR: 14999 } },
        features: [
          { label: 'Developer hours', value: '10', highlight: true },
          { label: 'Effective hourly rate', value: '₹1,500' },
          { label: 'Scope agreed before work starts', value: 'true' },
          { label: 'Progress updates', value: 'true' },
        ],
      },
      {
        slug: 'dev-25-hours',
        name: '25 Hours',
        description: 'A larger feature or several smaller ones.',
        featured: true,
        prices: { ONE_TIME: { INR: 34999 } },
        features: [
          { label: 'Developer hours', value: '25', highlight: true },
          { label: 'Effective hourly rate', value: '₹1,400' },
          { label: 'Scope agreed before work starts', value: 'true' },
          { label: 'Progress updates', value: 'true' },
        ],
      },
      {
        slug: 'dev-60-hours',
        name: '60 Hours',
        description: 'Substantial custom work over several weeks.',
        prices: { ONE_TIME: { INR: 74999 } },
        features: [
          { label: 'Developer hours', value: '60', highlight: true },
          { label: 'Effective hourly rate', value: '₹1,250' },
          { label: 'Scope agreed before work starts', value: 'true' },
          { label: 'Progress updates', value: 'true' },
        ],
      },
    ],
  },

  'website-maintenance': {
    tagline: 'We keep your website updated, backed up and secure',
    description: 'Monthly care for your website: updates, backups, monitoring and content edits. Pay monthly, or yearly and get two months free. Cancel any time, effective at the end of the paid period.',
    plans: [
      {
        slug: 'care-basic',
        name: 'Care Basic',
        description: 'Essential upkeep for a small website.',
        prices: { MONTHLY: { INR: 2499 }, YEARLY: { INR: 24990 } },
        features: [
          { label: 'Core, theme and plugin updates', value: 'true' },
          { label: 'Backups', value: 'Weekly' },
          { label: 'Uptime monitoring', value: 'true' },
          { label: 'Security scan', value: 'true' },
          { label: 'Content edits per month', value: '1 hour', highlight: true },
        ],
      },
      {
        slug: 'care-business',
        name: 'Care Business',
        description: 'For a business website that changes often.',
        featured: true,
        prices: { MONTHLY: { INR: 4999 }, YEARLY: { INR: 49990 } },
        features: [
          { label: 'Core, theme and plugin updates', value: 'true' },
          { label: 'Backups', value: 'Daily' },
          { label: 'Uptime monitoring', value: 'true' },
          { label: 'Security scan', value: 'true' },
          { label: 'Content edits per month', value: '3 hours', highlight: true },
          { label: 'Monthly report', value: 'true' },
        ],
      },
      {
        slug: 'care-pro',
        name: 'Care Pro',
        description: 'Priority care for a busy or business-critical site.',
        prices: { MONTHLY: { INR: 9999 }, YEARLY: { INR: 99990 } },
        features: [
          { label: 'Core, theme and plugin updates', value: 'true' },
          { label: 'Backups', value: 'Daily' },
          { label: 'Uptime monitoring', value: 'true' },
          { label: 'Security scan', value: 'true' },
          { label: 'Content edits per month', value: '8 hours', highlight: true },
          { label: 'Monthly report', value: 'true' },
          { label: 'Speed checks', value: 'true' },
          { label: 'Priority support', value: 'true' },
        ],
      },
    ],
  },

  'seo-services': {
    tagline: 'Search engine optimisation that grows how people find you',
    description: 'Monthly SEO work with a clear report of what was done and how your search visibility is changing. No ranking guarantees. Cancel any time, effective at the end of the paid month.',
    plans: [
      {
        slug: 'local-seo',
        name: 'Local SEO',
        description: 'Be found by customers searching near you.',
        prices: { MONTHLY: { INR: 9999 } },
        features: [
          { label: 'Keywords tracked', value: '10', highlight: true },
          { label: 'Google Business Profile optimisation', value: 'true' },
          { label: 'On-page fixes', value: 'true' },
          { label: 'Monthly report', value: 'true' },
        ],
      },
      {
        slug: 'business-seo',
        name: 'Business SEO',
        description: 'Steady growth in search for a business website.',
        featured: true,
        prices: { MONTHLY: { INR: 19999 } },
        features: [
          { label: 'Keywords tracked', value: '25', highlight: true },
          { label: 'Google Business Profile optimisation', value: 'true' },
          { label: 'On-page fixes', value: 'true' },
          { label: 'Monthly report', value: 'true' },
          { label: 'Articles written per month', value: '2' },
          { label: 'Technical SEO audit', value: 'true' },
          { label: 'Link building', value: 'true' },
        ],
      },
      {
        slug: 'advanced-seo',
        name: 'Advanced SEO',
        description: 'For competitive markets and larger sites.',
        prices: { MONTHLY: { INR: 34999 } },
        features: [
          { label: 'Keywords tracked', value: '50', highlight: true },
          { label: 'Google Business Profile optimisation', value: 'true' },
          { label: 'On-page fixes', value: 'true' },
          { label: 'Monthly report', value: 'true' },
          { label: 'Articles written per month', value: '4' },
          { label: 'Technical SEO audit', value: 'true' },
          { label: 'Link building', value: 'true' },
          { label: 'Competitor analysis', value: 'true' },
        ],
      },
    ],
  },

  'digital-marketing': {
    tagline: 'Social media and ad campaigns managed for you',
    description: 'Monthly social media and advertising management. Advertising spend is paid separately, directly to the ad platforms. Cancel any time, effective at the end of the paid month.',
    plans: [
      {
        slug: 'social-starter',
        name: 'Social Starter',
        description: 'A consistent presence on two platforms.',
        prices: { MONTHLY: { INR: 11999 } },
        features: [
          { label: 'Social platforms', value: '2', highlight: true },
          { label: 'Posts per month', value: '12' },
          { label: 'Monthly report', value: 'true' },
        ],
      },
      {
        slug: 'growth',
        name: 'Growth',
        description: 'More content plus paid campaigns.',
        featured: true,
        prices: { MONTHLY: { INR: 24999 } },
        features: [
          { label: 'Social platforms', value: '3', highlight: true },
          { label: 'Posts per month', value: '20' },
          { label: 'Monthly report', value: 'true' },
          { label: 'Ad campaign management', value: 'Meta ads' },
          { label: 'Monthly ad spend managed', value: 'Up to ₹50,000' },
        ],
      },
      {
        slug: 'performance',
        name: 'Performance',
        description: 'Full social and search advertising.',
        prices: { MONTHLY: { INR: 44999 } },
        features: [
          { label: 'Social platforms', value: '4', highlight: true },
          { label: 'Posts per month', value: '30, including 4 reels' },
          { label: 'Monthly report', value: 'true' },
          { label: 'Ad campaign management', value: 'Google and Meta ads' },
          { label: 'Monthly ad spend managed', value: 'Up to ₹1,50,000' },
        ],
      },
    ],
  },
};
