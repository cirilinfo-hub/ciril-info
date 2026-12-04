/**
 * Publishes Ciril Info's packages (packages.ts) for every product, or the ones named.
 *
 * Run it in any environment:  node dist-seed/prisma/catalog/setup.js [--products=wordpress-hosting,seo-services] [--currencies=INR]
 * (dev: npx tsx prisma/catalog/setup.ts). Safe to run again: see run.ts.
 */
import { CATALOG } from './packages.js';
import { runCatalog } from './run.js';

runCatalog(Object.keys(CATALOG), 'catalog-setup').catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
