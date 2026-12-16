export interface SocialLink {
  key: string;
  label: string;
  url: string;
  /** SVG path data for a 24×24 outline icon. */
  paths: string[];
}

export interface SocialSource {
  whatsapp: string | null;
  social: { facebook: string | null; instagram: string | null; linkedin: string | null; x: string | null; youtube: string | null };
}

const ICONS: Record<string, { label: string; paths: string[] }> = {
  linkedin: { label: 'LinkedIn', paths: ['M3 7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z', 'M8 11v5M8 8v.01M12 16v-5M12 13a2.5 2.5 0 0 1 5 0v3'] },
  facebook: { label: 'Facebook', paths: ['M14 8h2.5V4.5H14A3.5 3.5 0 0 0 10.5 8v2H8v3.5h2.5V21H14v-7.5h2.5L17 10h-3V8.5c0-.3.2-.5.5-.5Z'] },
  instagram: { label: 'Instagram', paths: ['M8.5 3.5h7a5 5 0 0 1 5 5v7a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5v-7a5 5 0 0 1 5-5Z', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M17 7v.01'] },
  x: { label: 'X', paths: ['M5 4l14 16M19 4 5 20'] },
  youtube: { label: 'YouTube', paths: ['M3 8a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z', 'M10 9.5v5l4.5-2.5Z'] },
  whatsapp: { label: 'WhatsApp', paths: ['M3.5 20.5l1.3-4.2A8.5 8.5 0 1 1 8 19.5Z', 'M9.2 8.8c0 3 2.6 5.8 5.6 6l1.2-1.4-1.9-1-.9.6c-.9-.4-1.5-1-1.9-1.9l.6-.9-1-1.9Z'] },
};

/** India's code is added to a 10-digit number; anything else must already include its country code. */
function whatsappUrl(raw: string | null): string | null {
  const digits = (raw ?? '').replace(/\D/g, '');
  const full = digits.length === 10 ? `91${digits}` : digits;
  return full.length >= 11 && full.length <= 15 ? `https://wa.me/${full}` : null;
}

/** The footer's social icons: only networks with an address are shown. */
export function socialLinks(company: SocialSource | null): SocialLink[] {
  if (!company) return [];
  const urls: [string, string | null][] = [
    ['linkedin', company.social.linkedin],
    ['facebook', company.social.facebook],
    ['instagram', company.social.instagram],
    ['x', company.social.x],
    ['youtube', company.social.youtube],
    ['whatsapp', whatsappUrl(company.whatsapp)],
  ];
  return urls.flatMap(([key, url]) => (url?.startsWith('https://') ? [{ key, url, ...ICONS[key]! }] : []));
}
