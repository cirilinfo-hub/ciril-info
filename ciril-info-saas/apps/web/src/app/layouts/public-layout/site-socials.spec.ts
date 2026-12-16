import { socialLinks } from './site-socials';

const none = { facebook: null, instagram: null, linkedin: null, x: null, youtube: null };

describe('socialLinks', () => {
  it('is empty when nothing is set, or before the company details load', () => {
    expect(socialLinks(null)).toEqual([]);
    expect(socialLinks({ whatsapp: null, social: none })).toEqual([]);
  });

  it('lists only the networks that have an address, in a fixed order', () => {
    const links = socialLinks({ whatsapp: null, social: { ...none, youtube: 'https://youtube.com/@c', linkedin: 'https://linkedin.com/company/c' } });
    expect(links.map((l) => [l.label, l.url])).toEqual([
      ['LinkedIn', 'https://linkedin.com/company/c'],
      ['YouTube', 'https://youtube.com/@c'],
    ]);
  });

  it('links WhatsApp to the number, adding India\'s code to a 10-digit number', () => {
    expect(socialLinks({ whatsapp: '+91 98765 43210', social: none })[0]?.url).toBe('https://wa.me/919876543210');
    expect(socialLinks({ whatsapp: '98765 43210', social: none })[0]?.url).toBe('https://wa.me/919876543210');
    expect(socialLinks({ whatsapp: '+1 (415) 555-0100', social: none })[0]?.url).toBe('https://wa.me/14155550100');
  });

  it('ignores a WhatsApp value that is not a usable number', () => {
    expect(socialLinks({ whatsapp: 'ask us', social: none })).toEqual([]);
  });

  it('never returns an address that is not https', () => {
    expect(socialLinks({ whatsapp: null, social: { ...none, facebook: 'javascript:alert(1)' } })).toEqual([]);
  });
});
