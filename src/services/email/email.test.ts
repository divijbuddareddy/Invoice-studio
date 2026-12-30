import { describe, expect, it } from 'vitest';
import {
  buildClientReminderPayload,
  buildInvoiceEmailPayload,
  buildTeamReminderPayload,
  isEmailConfigured,
  parseEmailList,
} from './email';
import { defaultSettings, emptyCompany, newDocument } from '../domain';

describe('email payload builders', () => {
  it('parses team email lists and validates configuration', () => {
    expect(parseEmailList('a@test.com, b@test.com; invalid')).toEqual(['a@test.com', 'b@test.com']);
    const s = defaultSettings();
    expect(isEmailConfigured(s)).toBe(false);
    s.emailEndpointUrl = '/api/send-email';
    s.emailFrom = 'billing@example.com';
    expect(isEmailConfigured(s)).toBe(true);
  });

  it('builds invoice email payload with tax breakdown, advance payment, and PDF attachment', () => {
    const s = { ...defaultSettings(), emailEndpointUrl: '/api/send-email', emailFrom: 'billing@example.com' };
    const co = { ...emptyCompany(), legalName: 'Acme Tech' };
    const doc = newDocument('invoice', s, co);
    doc.number = 'INV-101';
    doc.client.name = 'Client Co';
    doc.client.email = 'client@example.com';
    doc.taxMode = 'intra';
    doc.advancePaid = 200;
    doc.items = [{
      id: '1', description: 'Consulting', serviceCode: '', quantity: 1, unit: 'fixed', customUnit: '',
      rate: 1000, discountType: 'fixed', discountValue: 0, taxRate: 18, taxTreatment: 'taxable',
    }];

    const payload = buildInvoiceEmailPayload(doc, [], s, 'JVBERi0xLjQ=', 'INV-101.pdf');
    expect(payload.from).toBe('billing@example.com');
    expect(payload.to).toEqual(['client@example.com']);
    expect(payload.subject).toContain('INV-101');
    expect(payload.text).toContain('Base Amount:');
    expect(payload.text).toContain('CGST:');
    expect(payload.text).toContain('SGST:');
    expect(payload.text).toContain('Total Invoice Amount:');
    expect(payload.text).toContain('Advance Payment:');
    expect(payload.attachments).toEqual([{ filename: 'INV-101.pdf', content: 'JVBERi0xLjQ=' }]);
  });

  it('builds client and team payment reminder payloads', () => {
    const s = {
      ...defaultSettings(),
      emailEndpointUrl: '/api/send-email',
      emailFrom: 'billing@example.com',
      teamReminderEmails: 'ops@example.com, finance@example.com',
    };
    const co = { ...emptyCompany(), legalName: 'Acme Tech' };
    const doc = newDocument('invoice', s, co);
    doc.number = 'INV-202';
    doc.client.name = 'Beta Ltd';
    doc.client.email = 'beta@example.com';

    const clientPayload = buildClientReminderPayload(doc, [], s);
    expect(clientPayload.subject).toContain('Payment Reminder: Invoice INV-202');
    expect(clientPayload.to).toEqual(['beta@example.com']);

    const teamPayload = buildTeamReminderPayload([{
      id: 'pay:1:2026-12-01',
      documentId: '1',
      invoiceNumber: 'INV-202',
      clientName: 'Beta Ltd',
      currency: 'INR',
      balanceMinor: 50000,
      grandTotalMinor: 50000,
      dueDate: '2026-12-01',
      status: 'overdue',
      daysOverdue: 5,
      read: false,
    }], s, co);
    expect(teamPayload.to).toEqual(['ops@example.com', 'finance@example.com']);
    expect(teamPayload.text).toContain('INV-202');
    expect(teamPayload.text).toContain('Overdue by 5 day(s)');
  });
});
