/**
 * Sets up the Website Design packages: four one-time plans, priced per market (INR, USD, CAD, AUD). The packages
 * live in packages.ts; setup.ts publishes every product.
 *
 * Run it in any environment:  node dist-seed/prisma/catalog/website-design.js [--currencies=INR]   (dev: npx tsx prisma/catalog/website-design.ts)
 * Run again with --currencies=USD,CAD,AUD to add those prices once overseas hosting is priced too. Safe to run again: see run.ts.
 */
import { runCatalog } from './run.js';

runCatalog(['website-design'], 'website-design').catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
