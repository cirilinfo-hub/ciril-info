import { AsyncPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { Art } from '../../../design-system/art/art';
import { Icon } from '../../../design-system/icon/icon';
import { PROCESS_STEPS, SERVICES } from '../content/services.content';
import { CtaBand } from '../shared/cta-band';
import { DomainSearch } from '../shared/domain-search';
import { FaqSection } from '../shared/faq-section';
import { ProcessSection } from '../shared/process-section';
import { ProjectCard } from '../shared/project-card';
import { ProjectDialog } from '../shared/project-dialog';
import { PublicApi, type PublicProject } from '../shared/public-api';
import { Reveal } from '../shared/reveal';
import { SectionHead } from '../shared/section-head';
import { TestimonialsSection } from '../shared/testimonials-section';
import { WHY_ITEMS } from '../content/why.content';
import { OrbitalBg } from './orbital-bg';

@Component({
  selector: 'ci-home',
  imports: [
    AsyncPipe, RouterLink, Icon, Art, Reveal, OrbitalBg, SectionHead, ProcessSection, ProjectCard, ProjectDialog,
    TestimonialsSection, FaqSection, CtaBand, DomainSearch,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    /* Home hero (design reference: dark orbital hero). */
    .ci-hero { position: relative; isolation: isolate; overflow: clip; background: #000; color: #fff; }
    .ci-hero-bg { position: absolute; inset: 0; z-index: -1; overflow: hidden; background: #000; }
    .ci-orbital { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .ci-hero-inner { display: grid; gap: 32px; align-items: center; min-height: 720px; padding-bottom: 48px; }
    @media (min-width: 1024px) {
      .ci-hero-inner { grid-template-columns: minmax(0, 1fr) minmax(0, 460px); padding-bottom: 56px; }
      .ci-hero-domain { align-self: end; }
    }
    .ci-hero-copy { max-width: 34rem; padding-block: 64px; }
    .ci-hero-h {
      margin: 0; color: #fff; font-family: var(--font-sans) !important; font-weight: 300;
      font-size: 2.5rem; line-height: 1.05; letter-spacing: -.03em; text-wrap: balance;
    }
    .ci-hero-h span { display: block; }
    .ci-hero-lead { margin: 24px 0 0; max-width: 28rem; font: 400 .95rem/1.625 var(--font-sans); color: rgba(255, 255, 255, .6); }
    .ci-hero-cta { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 32px; }
    .ci-hero-btn {
      display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 12px 24px;
      border-radius: 999px; font: 500 14px/20px var(--font-sans); text-decoration: none;
      transition: background-color .15s, color .15s, box-shadow .15s;
    }
    .ci-hero-btn--solid { background: #fff; color: #000; }
    .ci-hero-btn--solid:hover { background: rgba(255, 255, 255, .9); }
    .ci-hero-btn--line { color: rgba(255, 255, 255, .8); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .2); }
    .ci-hero-btn--line:hover { color: #fff; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .4); }
    .ci-hero-btn:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(255, 255, 255, .6); }
    @media (min-width: 640px) { .ci-hero-h { font-size: 3.75rem; } }
    @media (min-width: 768px) { .ci-hero-lead { margin-top: 28px; } .ci-hero-cta { margin-top: 40px; } }
    @media (min-width: 1024px) { .ci-hero-h { font-size: 4.25rem; } }
    @media (max-width: 767px) { .ci-hero-inner { min-height: 92svh; align-items: flex-start; } .ci-hero-copy { padding-top: 56px; padding-bottom: 0; } }
    @media (prefers-reduced-motion: no-preference) {
      @keyframes ci-hero-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
      .ci-hero-copy > * { animation: ci-hero-rise .7s cubic-bezier(.16, 1, .3, 1) both; }
      .ci-hero-lead { animation-delay: .12s; }
      .ci-hero-cta { animation-delay: .24s; }
      .ci-hero-domain { animation: ci-hero-rise .7s .36s cubic-bezier(.16, 1, .3, 1) both; }
    }
    /* Services: heading beside the decorative showcase picture (design reference). */
    .ci-svc-split { display: grid; gap: var(--space-8, 40px); align-items: center; margin-bottom: var(--space-10, 48px); }
    .ci-svc-split ci-section-head { display: block; }
    @media (min-width: 1024px) { .ci-svc-split { grid-template-columns: minmax(0, 1fr) minmax(0, 440px); gap: var(--space-16, 64px); } }

    /* Domain search, glass card at the bottom right of the hero. */
    .ci-hero-domain {
      display: grid; gap: 14px; padding: 24px; border-radius: 20px; color: #fff;
      background: rgba(255, 255, 255, .06); border: 1px solid rgba(255, 255, 255, .14);
      -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
    }
    .ci-hero-domain h2 { margin: 0; color: #fff; font: 600 22px/28px var(--font-display); letter-spacing: -.01em; }
    .ci-hero-domain p { margin: 0; color: rgba(255, 255, 255, .7); font: 400 14px/22px var(--font-sans); }
    .ci-hero-domain .more a { color: #fff; font-weight: 600; text-underline-offset: 3px; }
    .ci-hero-domain .more a:hover { color: #C6D1FC; }
    .ci-hero-domain .more a:focus-visible { outline: none; border-radius: 4px; box-shadow: 0 0 0 3px rgba(255, 255, 255, .6); }
  `,
  template: `
    <section class="ci-hero" aria-labelledby="hero-h">
      <div class="ci-hero-bg"><canvas ciOrbitalBg class="ci-orbital"></canvas></div>
      <div class="cx-container cx-container--xl ci-hero-inner">
        <div class="ci-hero-copy">
          <!-- Explicit {{ ' ' }} separators: Angular strips newline-only whitespace between
               elements, which would join the lines into one word for screen readers. -->
          <h1 class="ci-hero-h" id="hero-h">
            <span>Build Your Digital Presence.</span>{{ ' ' }}<span>Accelerate Your Growth.</span>
          </h1>
          <p class="ci-hero-lead">
            From stunning websites to powerful digital marketing strategies, Ciril Info helps your business stand out,
            connect with customers, and grow online.
          </p>
          <div class="ci-hero-cta">
            <a routerLink="/contact" class="ci-hero-btn ci-hero-btn--solid">Let’s Get Started</a>
            <a routerLink="/services" class="ci-hero-btn ci-hero-btn--line">Explore Our Services</a>
          </div>
        </div>
        <div class="ci-hero-domain" aria-labelledby="domain-h" role="region">
          <h2 id="domain-h">Find your domain name</h2>
          <p>Check if the name you want is free, and see what it costs to register.</p>
          <ci-domain-search tone="dark" />
          <p class="more"><a routerLink="/domains">See all domain prices</a></p>
        </div>
      </div>
    </section>

    <div class="cx-marquee" role="region" aria-label="Our services">
      <div class="cx-marquee-track">
        @for (g of [0, 1]; track g) {
          <div class="cx-marquee-group" [attr.aria-hidden]="g === 1 ? 'true' : null">
            @for (s of services; track s.slug) {
              <span class="cx-marquee-item">{{ s.name }}<i></i></span>
            }
          </div>
        }
      </div>
    </div>

    <section class="cx-section cx-section--subtle" aria-labelledby="value-h">
      <div class="cx-container">
        <ci-section-head
          overline="Why it matters"
          title="Everything Your Business Needs to"
          highlight="Grow Online"
          lead="One team for the full journey, from the first idea to a presence that keeps growing."
          headingId="value-h"
        />
        <div class="cx-cols">
          @for (v of values; track v.title; let i = $index) {
            <div ciReveal class="cx-col">
              <div class="cx-col-top"><span class="cx-col-n">{{ '0' + (i + 1) }}</span><ci-art set="value" [index]="i" /></div>
              <h3>{{ v.title }}</h3>
              <p>{{ v.text }}</p>
            </div>
          }
        </div>
        <div ciReveal class="cx-stats-wrap">
          <div class="cf-stats">
            @if (claimStats$ | async; as stats) {
              @for (s of stats.length ? stats : facts; track s.label) {
                <div class="cf-stat"><strong>{{ s.value }}</strong><span>{{ s.label }}</span></div>
              }
            }
          </div>
        </div>
      </div>
    </section>

    <section class="cx-section" aria-labelledby="svc-h" id="services">
      <div class="cx-container">
        <div class="ci-svc-split">
          <ci-section-head
            overline="What we do"
            title="Complete Digital Solutions"
            highlight="Under One Roof"
            lead="Five connected services that take your business from first idea to a growing online presence."
            headingId="svc-h"
          />
          <div class="ci-showcase" aria-hidden="true">
            <span class="ci-showcase-orbit"></span>
            <div class="ci-showcase-frame"></div>
            <span class="ci-showcase-dot ci-showcase-dot--a"></span>
            <span class="ci-showcase-dot ci-showcase-dot--b"></span>
          </div>
        </div>
        <ol class="cx-index">
          @for (s of services; track s.slug; let i = $index) {
            <li ciReveal class="cx-index-row">
              <span class="cx-index-num">{{ '0' + (i + 1) }}</span>
              <div class="cx-index-art"><img class="ci-svc-photo" [src]="'/images/services/' + s.slug + '.jpg'" alt="" width="880" height="440" loading="lazy" decoding="async" /></div>
              <div class="cx-index-main">
                <h3><ci-art set="svcIcon" [index]="i" />{{ s.name }}</h3>
                <p>{{ s.tagline }}</p>
                <a class="cx-index-cta" [routerLink]="['/services', s.slug]">{{ s.exploreLabel }}<ci-icon name="arrow-right" [size]="16" /></a>
              </div>
              <ul class="cx-feat cx-index-feat" [attr.aria-label]="s.name + ' features'">
                @for (f of s.features; track f.title) { <li><ci-icon name="check" [size]="16" />{{ f.title }}</li> }
              </ul>
              <span class="cx-index-go" aria-hidden="true"><ci-icon name="arrow-right" /></span>
            </li>
          }
        </ol>
      </div>
    </section>

    <section class="cx-section cx-section--subtle" aria-labelledby="why-h">
      <div class="cx-container cx-why">
        <div ciReveal class="cx-why-intro">
          <span class="cx-overline">Why Ciril Info</span>
          <h2 class="cx-h2" id="why-h">Why Businesses Choose <span class="cx-hl">Ciril Info</span></h2>
          <p class="cx-lead">More than a web design company: a complete digital partner for businesses that want to build, establish, promote and grow online.</p>
          <div><a routerLink="/about" class="cf-btn cf-btn-secondary">About Ciril Info <ci-icon name="arrow-right" [size]="16" /></a></div>
        </div>
        <div class="cx-why-list">
          @for (w of why; track w.title; let i = $index) {
            <div ciReveal class="cx-why-item">
              <span class="cf-tile"><ci-art set="why" [index]="i" /></span>
              <h3>{{ w.title }}</h3>
              <p>{{ w.text }}</p>
            </div>
          }
        </div>
      </div>
    </section>

    <ci-process-section tone="dark" />

    @if (projects$ | async; as projects) {
      @if (projects.length) {
        <section class="cx-section" aria-labelledby="work-h">
          <div class="cx-container">
            <ci-section-head
              overline="Our work"
              title="A Look at How We"
              highlight="Approach Projects"
              [lead]="sampleNote(projects)"
              headingId="work-h"
            />
            <div class="cx-work-grid">
              @for (p of projects; track p.slug) { <ci-project-card [project]="p" (details)="open.set($event)" /> }
            </div>
            <div ciReveal><a routerLink="/our-work" class="cf-btn cf-btn-primary cf-btn-lg">{{ projects[0]?.isSample ? 'View All Sample Work' : 'View All Work' }}</a></div>
          </div>
        </section>
      }
    }
    @if (open(); as p) { <ci-project-dialog [project]="p" (closed)="open.set(null)" /> }

    <ci-testimonials-section placement="home" />
    <ci-faq-section topic="home" [withArt]="true" />
    <ci-cta-band />
  `,
})
export class Home {
  private readonly api = inject(PublicApi);

  protected readonly services = SERVICES;
  protected readonly why = WHY_ITEMS;
  protected readonly open = signal<PublicProject | null>(null);

  protected readonly values = [
    { title: 'Creative Excellence', text: 'Design with a point of view, shaped around your brand and the people you want to reach.' },
    { title: 'Smart Technology', text: 'Modern, dependable tools chosen to fit your goals, not to follow trends.' },
    { title: 'Digital Growth', text: 'Websites, marketing and promotions that work together to move your business forward.' },
    { title: 'Reliable Support', text: 'A partner who stays available after launch, with clear communication along the way.' },
  ];

  /** Structural facts about this site's own offer (counted from its content, not claimed results). */
  protected readonly facts = [
    { value: String(SERVICES.length), label: 'Core digital services' },
    { value: String(PROCESS_STEPS.length), label: 'Step process, from discovery to growth' },
    { value: '1', label: 'Partner for your whole digital presence' },
  ];

  /** Real, admin-entered figures replace the structural facts once configured. */
  protected readonly claimStats$ = this.api.site().pipe(map((s) => s?.claims.stats ?? []));
  protected readonly projects$ = this.api.projects().pipe(map((p) => p.slice(0, 4)));

  protected sampleNote(projects: PublicProject[]): string {
    return projects.every((p) => p.isSample)
      ? 'These are sample projects created to demonstrate our approach. They are not client work, and real projects will replace them as they are shared.'
      : 'A selection of recent projects across design, development, marketing and promotion.';
  }
}
