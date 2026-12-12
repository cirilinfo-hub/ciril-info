import type { Routes } from '@angular/router';
import { PublicLayout } from '../../layouts/public-layout/public-layout';

const SUFFIX = 'Ciril Info';

/** Public website routes. Each page is lazy-loaded. */
export const PUBLIC_ROUTES: Routes = [
  {
    path: '',
    component: PublicLayout,
    children: [
      { path: '', data: { description: 'Websites, web hosting, domains, business email, SEO and digital marketing for businesses, from Ciril Info.' }, title: `${SUFFIX} — Build Your Digital Presence`, loadComponent: () => import('./home/home').then((m) => m.Home) },
      { path: 'about', data: { description: 'Who Ciril Info is and how we design, build, host and grow websites for businesses.' }, title: `About Us — ${SUFFIX}`, loadComponent: () => import('./about/about').then((m) => m.About) },
      { path: 'services', data: { description: 'Website design, web development, digital marketing, online promotion and domain services from Ciril Info.' }, title: `Services — ${SUFFIX}`, loadComponent: () => import('./services/services').then((m) => m.Services) },
      // The page sets its own title from the service.
      { path: 'services/:slug', loadComponent: () => import('./services/service-detail').then((m) => m.ServiceDetail) },
      { path: 'hosting', data: { description: 'Web hosting, WordPress hosting and business email plans from Ciril Info.' }, title: `Hosting — ${SUFFIX}`, loadComponent: () => import('./hosting/hosting').then((m) => m.Hosting) },
      { path: 'hosting/:slug', loadComponent: () => import('./hosting/hosting-product').then((m) => m.HostingProduct) },
      { path: 'domains', data: { description: 'Search for a domain name and see registration, renewal and transfer prices.' }, title: `Domains — ${SUFFIX}`, loadComponent: () => import('./domains/domains').then((m) => m.Domains) },
      { path: 'pricing', data: { description: 'Plans and prices for hosting, websites, maintenance, SEO and digital marketing.' }, title: `Pricing — ${SUFFIX}`, loadComponent: () => import('./pricing/pricing').then((m) => m.Pricing) },
      { path: 'our-work', data: { description: 'Websites and digital projects delivered by Ciril Info.' }, title: `Our Work — ${SUFFIX}`, loadComponent: () => import('./our-work/our-work').then((m) => m.OurWork) },
      { path: 'contact', data: { description: 'Contact Ciril Info about a website, hosting, domains, email or marketing.' }, title: `Contact — ${SUFFIX}`, loadComponent: () => import('./contact/contact').then((m) => m.Contact) },
      { path: 'help', data: { description: 'Guides and answers about hosting, domains, email, billing and your Ciril Info account.' }, title: `Help Centre — ${SUFFIX}`, loadComponent: () => import('./help/help').then((m) => m.Help) },
      // The page sets its own title from the article.
      { path: 'help/:slug', loadComponent: () => import('./help/help-article').then((m) => m.HelpArticle) },
      // Legal pages: one component, the slug comes from route data.
      ...(['privacy-policy', 'terms-and-conditions', 'refund-policy', 'cancellation-policy', 'sla'] as const).map((slug) => ({
        path: slug,
        data: { slug },
        loadComponent: () => import('./legal/legal').then((m) => m.Legal),
      })),
      { path: '**', data: { description: 'This page could not be found.' }, title: `Page not found — ${SUFFIX}`, loadComponent: () => import('./not-found/not-found').then((m) => m.NotFound) },
    ],
  },
];
