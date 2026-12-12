/**
 * Publishes the packages in packages.ts. Used by setup.ts (any products) and website-design.ts (kept for its documented command).
 *
 * - A product with no plans gets its plans created, priced in the given currencies (default INR only), and is published.
 * - A product that has plans only gets prices it lacks: a missing currency or billing cycle on a plan this file knows.
 *   Overseas prices go live together with overseas hosting prices: once a currency has any price, visitors from that
 *   market see it, and plans without a price in it are hidden from them.
 * It never changes a price, feature or plan that already exists, so it is safe to run again; edits belong in the admin portal.
 */
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../../src/generated/prisma/client.js';
import { CATALOG, type Currency, type Cycle, type Pkg } from './packages.js';

const ALL: Currency[] = ['INR', 'USD', 'CAD', 'AUD'];

function listArg(name: string, fallback: string[]): string[] {
  const v = process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  return v ? v.split(',').map((s) => s.trim()).filter(Boolean) : fallback;
}

/** Price rows for the given currencies; a cycle without a price in a currency is skipped. Renewal is the same price. */
function priceRows(p: Pkg, currencies: Currency[], skip: (cycle: Cycle, currency: Currency) => boolean = () => false) {
  const rows: { billingCycle: Cycle; currency: Currency; price: Prisma.Decimal; renewalPrice: Prisma.Decimal }[] = [];
  for (const [cycle, money] of Object.entries(p.prices) as [Cycle, Partial<Record<Currency, number>>][]) {
    for (const currency of currencies) {
      const amount = money[currency];
      if (amount === undefined || skip(cycle, currency)) continue;
      const d = new Prisma.Decimal(amount.toFixed(2));
      rows.push({ billingCycle: cycle, currency, price: d, renewalPrice: d });
    }
  }
  return rows;
}

export async function runCatalog(defaultProducts: string[], script: string) {
  config({ path: ['.env', '../../.env'], quiet: true });
  const url = process.env['DATABASE_URL_PLATFORM'];
  if (!url) throw new Error('DATABASE_URL_PLATFORM is not set');

  const currencies = listArg('currencies', ['INR']).map((c) => c.toUpperCase()) as Currency[];
  if (!currencies.length || currencies.some((c) => !ALL.includes(c))) throw new Error(`--currencies must be a list of ${ALL.join(', ')}`);
  const products = listArg('products', defaultProducts);
  const unknown = products.filter((s) => !CATALOG[s]);
  if (unknown.length) throw new Error(`Unknown product(s): ${unknown.join(', ')}. Known: ${Object.keys(CATALOG).join(', ')}`);

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    for (const slug of products) {
      const entry = CATALOG[slug]!;
      const product = await prisma.product.findUnique({
        where: { slug },
        select: { id: true, name: true, plans: { select: { id: true, slug: true, pricingVersions: { where: { effectiveTo: null }, select: { currency: true, billingCycle: true } } } } },
      });
      if (!product) throw new Error(`Product "${slug}" not found. Run the seed first.`);

      if (product.plans.length === 0) {
        await prisma.$transaction(async (tx) => {
          for (const [i, p] of entry.plans.entries()) {
            await tx.plan.create({
              data: {
                productId: product.id,
                slug: p.slug,
                name: p.name,
                description: p.description,
                isFeatured: p.featured ?? false,
                status: 'PUBLISHED',
                sortOrder: i,
                limits: (p.limits ?? {}) as Prisma.InputJsonValue,
                panelPackage: p.panelPackage ?? null,
                features: { create: p.features.map((f, j) => ({ label: f.label, value: f.value ?? null, highlight: f.highlight ?? false, sortOrder: j })) },
                pricingVersions: { create: priceRows(p, currencies) },
              },
            });
          }
          await tx.product.update({ where: { id: product.id }, data: { tagline: entry.tagline, description: entry.description, status: 'PUBLISHED' } });
          await tx.auditLog.create({
            data: { action: 'catalog.setup', entityType: 'product', entityId: product.id, metadata: { script, currencies, plans: entry.plans.map((p) => p.slug) } as Prisma.InputJsonValue },
          });
        });
        console.log(`${product.name}: ${entry.plans.length} plans published, priced in ${currencies.join(', ')}.`);
        continue;
      }

      // Plans exist: only add prices a known plan does not have yet.
      let added = 0;
      await prisma.$transaction(async (tx) => {
        for (const plan of product.plans) {
          const pkg = entry.plans.find((p) => p.slug === plan.slug);
          if (!pkg) continue; // a plan an admin added: not ours to price
          const rows = priceRows(pkg, currencies, (cycle, currency) => plan.pricingVersions.some((v) => v.currency === currency && v.billingCycle === cycle));
          if (!rows.length) continue;
          await tx.pricingVersion.createMany({ data: rows.map((r) => ({ ...r, planId: plan.id })) });
          added += rows.length;
        }
        if (added) {
          await tx.auditLog.create({ data: { action: 'catalog.prices_added', entityType: 'product', entityId: product.id, metadata: { script, currencies } as Prisma.InputJsonValue } });
        }
      });
      console.log(added ? `${product.name}: added ${added} price(s) in ${currencies.join(', ')}.` : `${product.name} already has its plans priced in ${currencies.join(', ')}; nothing changed.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}
