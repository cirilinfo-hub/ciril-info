/**
 * Sets up the Website Design packages: four one-time plans, priced per market (INR, USD, CAD, AUD).
 * Prices were agreed with the business on 2026-12-04 against market research for India, the USA, Canada
 * and Australia; GST or other tax is added at invoice as usual. Hosting and domains are sold separately.
 *
 * Run it in any environment:  node dist-seed/prisma/catalog/website-design.js [--currencies=INR]   (dev: npx tsx prisma/catalog/website-design.ts)
 *
 * - On an empty product it creates and publishes the four plans, priced in the given currencies (default INR only).
 * - Run again with other currencies (e.g. --currencies=USD,CAD,AUD) to add those prices to the existing plans.
 *   Overseas prices go live together with overseas hosting prices: once a currency has any price, visitors from that
 *   market see it, and plans without a price in it are hidden from them.
 * It never changes a price, feature or plan that already exists, so it is safe to run again; edits belong in the admin portal.
 */
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../../src/generated/prisma/client.js';

config({ path: ['.env', '../../.env'], quiet: true });

const url = process.env['DATABASE_URL_PLATFORM'];
if (!url) throw new Error('DATABASE_URL_PLATFORM is not set');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

type Money = { INR: number; USD: number; CAD: number; AUD: number };
const ALL: (keyof Money)[] = ['INR', 'USD', 'CAD', 'AUD'];
const arg = process.argv.find((a) => a.startsWith('--currencies='))?.split('=')[1];
const CURRENCIES = (arg ? arg.split(',').map((c) => c.trim().toUpperCase()) : ['INR']) as (keyof Money)[];
if (!CURRENCIES.length || CURRENCIES.some((c) => !ALL.includes(c))) throw new Error(`--currencies must be a list of ${ALL.join(', ')}`);
const priceRows = (p: Pkg, only: (keyof Money)[]) =>
  only.map((currency) => ({
    billingCycle: 'ONE_TIME' as const,
    currency,
    price: new Prisma.Decimal(p.price[currency].toFixed(2)),
    // One-time: the renewal price is never charged, but the column is required, so it mirrors the price.
    renewalPrice: new Prisma.Decimal(p.price[currency].toFixed(2)),
  }));
interface Pkg {
  slug: string;
  name: string;
  description: string;
  featured?: boolean;
  price: Money;
  features: { label: string; value?: string; highlight?: boolean }[];
}

const PRODUCT = {
  slug: 'website-design',
  tagline: 'Website design and build, priced as one fixed payment',
  description:
    'A professionally designed, responsive website built for your business. One-time price for design and build; hosting and domain are separate. Need something different? Ask us for a quote.',
};

// Feature labels are shared across packages so the comparison table lines up row by row.
const PACKAGES: Pkg[] = [
  {
    slug: 'landing-page',
    name: 'Landing Page',
    description: 'One focused page for a campaign, launch or lead capture.',
    price: { INR: 9999, USD: 399, CAD: 549, AUD: 599 },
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
    price: { INR: 24999, USD: 999, CAD: 1349, AUD: 1499 },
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
    price: { INR: 49999, USD: 1999, CAD: 2699, AUD: 2999 },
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
    price: { INR: 74999, USD: 2999, CAD: 3999, AUD: 4499 },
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
];

async function main() {
  const product = await prisma.product.findUnique({ where: { slug: PRODUCT.slug }, select: { id: true, plans: { select: { id: true, slug: true, pricingVersions: { where: { billingCycle: 'ONE_TIME', effectiveTo: null }, select: { currency: true } } } } } });
  if (!product) throw new Error(`Product "${PRODUCT.slug}" not found. Run the seed first.`);

  if (product.plans.length === 0) {
    await prisma.$transaction(async (tx) => {
      for (const [i, p] of PACKAGES.entries()) {
        await tx.plan.create({
          data: {
            productId: product.id,
            slug: p.slug,
            name: p.name,
            description: p.description,
            isFeatured: p.featured ?? false,
            status: 'PUBLISHED',
            sortOrder: i,
            features: { create: p.features.map((f, j) => ({ label: f.label, value: f.value ?? null, highlight: f.highlight ?? false, sortOrder: j })) },
            pricingVersions: { create: priceRows(p, CURRENCIES) },
          },
        });
      }
      await tx.product.update({ where: { id: product.id }, data: { tagline: PRODUCT.tagline, description: PRODUCT.description, status: 'PUBLISHED' } });
      await tx.auditLog.create({
        data: { action: 'catalog.setup', entityType: 'product', entityId: product.id, metadata: { script: 'website-design', currencies: CURRENCIES, plans: PACKAGES.map((p) => p.slug) } as Prisma.InputJsonValue },
      });
    });
    console.log(`Website Design: ${PACKAGES.length} plans published, priced in ${CURRENCIES.join(', ')}.`);
    return;
  }

  // Plans exist: only add prices in currencies a plan does not have yet.
  let added = 0;
  await prisma.$transaction(async (tx) => {
    for (const plan of product.plans) {
      const pkg = PACKAGES.find((p) => p.slug === plan.slug);
      if (!pkg) continue; // a plan an admin added: not ours to price
      const missing = CURRENCIES.filter((c) => !plan.pricingVersions.some((v) => v.currency === c));
      if (!missing.length) continue;
      await tx.pricingVersion.createMany({ data: priceRows(pkg, missing).map((r) => ({ ...r, planId: plan.id })) });
      added += missing.length;
    }
    if (added) {
      await tx.auditLog.create({ data: { action: 'catalog.prices_added', entityType: 'product', entityId: product.id, metadata: { script: 'website-design', currencies: CURRENCIES } as Prisma.InputJsonValue } });
    }
  });
  console.log(added ? `Website Design: added ${added} price(s) in ${CURRENCIES.join(', ')}.` : `Website Design already has plans priced in ${CURRENCIES.join(', ')}; nothing changed.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
