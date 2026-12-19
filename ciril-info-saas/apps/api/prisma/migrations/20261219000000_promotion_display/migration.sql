-- Public-site display settings for promotions (banner and landing-page popup).
ALTER TABLE "promotions" ADD COLUMN "show_banner" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "promotions" ADD COLUMN "show_popup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "promotions" ADD COLUMN "popup_title" VARCHAR(160);
ALTER TABLE "promotions" ADD COLUMN "popup_body" VARCHAR(600);
ALTER TABLE "promotions" ADD COLUMN "cta_label" VARCHAR(60);
ALTER TABLE "promotions" ADD COLUMN "cta_url" VARCHAR(500);
