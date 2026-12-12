/** Pages of the public website that exist whatever is published. */
export const STATIC_PATHS = ['/', '/about', '/services', '/hosting', '/domains', '/pricing', '/our-work', '/contact', '/help'] as const;

/** The service pages are part of the website itself (web: features/public/content/services.content.ts). */
export const SERVICE_SLUGS = ['web-design', 'web-development', 'digital-marketing', 'online-promotions', 'domain-services'] as const;

const escape = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function buildSitemap(base: string, paths: readonly string[]): string {
  const root = base.replace(/\/+$/, '');
  const urls = [...new Set(paths)].map((p) => `  <url><loc>${escape(root + p)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
