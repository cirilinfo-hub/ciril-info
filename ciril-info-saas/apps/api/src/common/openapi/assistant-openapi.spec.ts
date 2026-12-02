import type { OpenAPIObject } from '@nestjs/swagger';
import { assistantDocument, assistantMayCall } from './assistant-openapi.js';

describe('assistantMayCall', () => {
  it('allows reads and marked writes on customer routes only', () => {
    expect(assistantMayCall('/api/v1/invoices', 'get', {})).toBe(true);
    expect(assistantMayCall('/api/v1/orders', 'post', {})).toBe(false);
    expect(assistantMayCall('/api/v1/tickets', 'post', { 'x-assistant': true })).toBe(true);
    expect(assistantMayCall('/api/v1/domains/{id}/transfer-out/code', 'get', { 'x-assistant': false })).toBe(false);
    expect(assistantMayCall('/api/v1/admin/tenants', 'get', {})).toBe(false);
    expect(assistantMayCall('/api/v1/webhooks/razorpay', 'post', { 'x-assistant': true })).toBe(false);
    expect(assistantMayCall('/api/v1/auth/me', 'get', {})).toBe(true);
    expect(assistantMayCall('/api/v1/auth/sessions', 'get', {})).toBe(false);
    expect(assistantMayCall('/health/ready', 'get', {})).toBe(false);
  });
});

describe('assistantDocument', () => {
  const full = {
    openapi: '3.0.0',
    info: { title: 'All', version: '1.0' },
    tags: [{ name: 'billing' }, { name: 'admin' }],
    paths: {
      '/api/v1/invoices': { get: { tags: ['billing'], responses: { 200: { description: '', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoiceList' } } } } } } },
      '/api/v1/orders': { post: { tags: ['billing'], requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderDto' } } } }, responses: {} } },
      '/api/v1/admin/tenants': { get: { tags: ['admin'], responses: { 200: { description: '', content: { 'application/json': { schema: { $ref: '#/components/schemas/AdminTenant' } } } } } } },
    },
    components: {
      schemas: {
        InvoiceList: { type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Invoice' } } } },
        Invoice: { type: 'object' },
        OrderDto: { type: 'object' },
        AdminTenant: { type: 'object' },
      },
    },
  } as unknown as OpenAPIObject;

  it('keeps allowed operations and only the schemas they use', () => {
    const d = assistantDocument(full, 'https://api.example.test/');
    expect(Object.keys(d.paths)).toEqual(['/api/v1/invoices']);
    expect(Object.keys(d.components!.schemas!)).toEqual(['Invoice', 'InvoiceList']);
    expect(d.tags).toEqual([{ name: 'billing' }]);
    expect(d.servers).toEqual([{ url: 'https://api.example.test' }]);
  });
});
