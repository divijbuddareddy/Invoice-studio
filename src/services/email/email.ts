// Client-side email helper that posts to the configured serverless relay (api/send-email.ts).
// Keeps RESEND_API_KEY on the server; never embeds secrets in the browser bundle.

import type { AppSettings, CompanyProfile, DocumentRecord, Payment } from '../../types';
import type { PendingPaymentReminder } from '../../features/notifications/notifications';
import { docSummary } from '../../features/payments/payments';
import { buildDocumentPdf } from '../pdf/pdf';
import { formatMoney } from '../../utils/money';
import { formatDate } from '../../utils/misc';

export interface EmailAttachment {
  filename: string;
  content: string; // base64
}

export interface EmailPayload {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
}

export function isEmailConfigured(settings?: AppSettings): boolean {
  return Boolean(settings?.emailEndpointUrl?.trim() && settings?.emailFrom?.trim());
}

export function parseEmailList(raw = ''): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.includes('@'));
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildInvoiceEmailPayload(
  doc: DocumentRecord,
  payments: Payment[],
  settings: AppSettings,
  pdfBase64?: string,
  filename?: string,
): EmailPayload {
  const { totals } = docSummary(doc, payments);
  const c = doc.currency;
  const f = (m: number) => formatMoney(m, c);
  const companyName = doc.companySnapshot.legalName || 'Our Team';
  const clientName = doc.client.contactPerson || doc.client.name || 'there';
  const subject = `Invoice ${doc.number} from ${companyName} (${f(totals.grandTotalMinor)})`;

  const lines = [
    `Dear ${clientName},`,
    '',
    `Please find attached invoice ${doc.number} from ${companyName}.`,
    '',
    `Base Amount: ${f(totals.baseAmountMinor)}`,
    ...(totals.cgstMinor > 0 ? [`CGST: ${f(totals.cgstMinor)}`] : []),
    ...(totals.sgstMinor > 0 ? [`SGST: ${f(totals.sgstMinor)}`] : []),
    ...(totals.igstMinor > 0 ? [`IGST: ${f(totals.igstMinor)}`] : []),
    `Total Invoice Amount: ${f(totals.grandTotalMinor)}`,
    ...(totals.advanceMinor > 0 ? [`Advance Payment: ${f(totals.advanceMinor)}`] : []),
    `Balance Due: ${f(Math.max(0, totals.balanceMinor))}${doc.dueDate ? ` (Due by ${formatDate(doc.dueDate)})` : ''}`,
    '',
    `Regards,`,
    companyName,
  ];

  const html = `
    <p>Dear ${escapeHtml(clientName)},</p>
    <p>Please find attached invoice <strong>${escapeHtml(doc.number)}</strong> from ${escapeHtml(companyName)}.</p>
    <table style="border-collapse:collapse;margin:12px 0;font-family:sans-serif;font-size:14px;">
      <tr><td style="padding:4px 12px 4px 0;color:#475569;">Base Amount</td><td style="padding:4px 0;text-align:right;">${escapeHtml(f(totals.baseAmountMinor))}</td></tr>
      ${totals.cgstMinor > 0 ? `<tr><td style="padding:4px 12px 4px 0;color:#475569;">CGST</td><td style="padding:4px 0;text-align:right;">${escapeHtml(f(totals.cgstMinor))}</td></tr>` : ''}
      ${totals.sgstMinor > 0 ? `<tr><td style="padding:4px 12px 4px 0;color:#475569;">SGST</td><td style="padding:4px 0;text-align:right;">${escapeHtml(f(totals.sgstMinor))}</td></tr>` : ''}
      ${totals.igstMinor > 0 ? `<tr><td style="padding:4px 12px 4px 0;color:#475569;">IGST</td><td style="padding:4px 0;text-align:right;">${escapeHtml(f(totals.igstMinor))}</td></tr>` : ''}
      <tr><td style="padding:6px 12px 4px 0;font-weight:bold;border-top:1px solid #cbd5e1;">Total Invoice Amount</td><td style="padding:6px 0 4px;text-align:right;font-weight:bold;border-top:1px solid #cbd5e1;">${escapeHtml(f(totals.grandTotalMinor))}</td></tr>
      ${totals.advanceMinor > 0 ? `<tr><td style="padding:4px 12px 4px 0;color:#475569;">Advance Payment</td><td style="padding:4px 0;text-align:right;">${escapeHtml(f(totals.advanceMinor))}</td></tr>` : ''}
      <tr><td style="padding:4px 12px 4px 0;font-weight:bold;">Balance Due</td><td style="padding:4px 0;text-align:right;font-weight:bold;">${escapeHtml(f(Math.max(0, totals.balanceMinor)))}${doc.dueDate ? ` (Due ${escapeHtml(formatDate(doc.dueDate))})` : ''}</td></tr>
    </table>
    <p>Regards,<br/>${escapeHtml(companyName)}</p>
  `.trim();

  return {
    from: settings.emailFrom?.trim() || '',
    to: [doc.client.email.trim()],
    subject,
    text: lines.join('\n'),
    html,
    ...(pdfBase64 && filename ? { attachments: [{ filename, content: pdfBase64 }] } : {}),
  };
}

export function buildClientReminderPayload(
  doc: DocumentRecord,
  payments: Payment[],
  settings: AppSettings,
  pdfBase64?: string,
  filename?: string,
): EmailPayload {
  const { totals } = docSummary(doc, payments);
  const f = (m: number) => formatMoney(m, doc.currency);
  const companyName = doc.companySnapshot.legalName || 'Our Team';
  const clientName = doc.client.contactPerson || doc.client.name || 'there';
  const dueText = doc.dueDate ? ` (due ${formatDate(doc.dueDate)})` : '';
  const subject = `Payment Reminder: Invoice ${doc.number} — ${f(Math.max(0, totals.balanceMinor))} pending`;

  const text = [
    `Dear ${clientName},`,
    '',
    `This is a gentle reminder that payment for invoice ${doc.number} is pending.`,
    `Total Invoice Amount: ${f(totals.grandTotalMinor)}`,
    ...(totals.advanceMinor > 0 ? [`Advance Payment Received: ${f(totals.advanceMinor)}`] : []),
    `Balance Due: ${f(Math.max(0, totals.balanceMinor))}${dueText}`,
    '',
    `Please find the invoice PDF attached. Let us know if you have any questions.`,
    '',
    `Regards,`,
    companyName,
  ].join('\n');

  const html = `
    <p>Dear ${escapeHtml(clientName)},</p>
    <p>This is a gentle reminder that payment for invoice <strong>${escapeHtml(doc.number)}</strong> is pending.</p>
    <ul>
      <li><strong>Total Invoice Amount:</strong> ${escapeHtml(f(totals.grandTotalMinor))}</li>
      ${totals.advanceMinor > 0 ? `<li><strong>Advance Payment Received:</strong> ${escapeHtml(f(totals.advanceMinor))}</li>` : ''}
      <li><strong>Balance Due:</strong> ${escapeHtml(f(Math.max(0, totals.balanceMinor)))}${escapeHtml(dueText)}</li>
    </ul>
    <p>Please find the invoice PDF attached. Let us know if you have any questions.</p>
    <p>Regards,<br/>${escapeHtml(companyName)}</p>
  `.trim();

  return {
    from: settings.emailFrom?.trim() || '',
    to: [doc.client.email.trim()],
    subject,
    text,
    html,
    ...(pdfBase64 && filename ? { attachments: [{ filename, content: pdfBase64 }] } : {}),
  };
}

export function buildTeamReminderPayload(
  reminders: PendingPaymentReminder[],
  settings: AppSettings,
  company?: CompanyProfile | null,
): EmailPayload {
  const companyName = company?.legalName || 'Software Invoice Studio';
  const to = parseEmailList(settings.teamReminderEmails);
  const subject = `Team Payment Reminder: ${reminders.length} pending client invoice${reminders.length === 1 ? '' : 's'}`;

  const lines = [
    `Pending client payments for ${companyName}:`,
    '',
    ...reminders.map((r) => {
      const due = r.daysOverdue === null
        ? 'No due date'
        : r.daysOverdue > 0
          ? `Overdue by ${r.daysOverdue} day(s)`
          : r.daysOverdue === 0
            ? 'Due today'
            : `Due in ${Math.abs(r.daysOverdue)} day(s)`;
      return `• ${r.invoiceNumber} — ${r.clientName}: ${formatMoney(r.balanceMinor, r.currency)} (${due})`;
    }),
  ];

  const rowsHtml = reminders
    .map((r) => {
      const due = r.daysOverdue === null
        ? 'No due date'
        : r.daysOverdue > 0
          ? `Overdue by ${r.daysOverdue}d`
          : r.daysOverdue === 0
            ? 'Due today'
            : `Due in ${Math.abs(r.daysOverdue)}d`;
      return `<tr>
        <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(r.invoiceNumber)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(r.clientName)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;text-align:right;">${escapeHtml(formatMoney(r.balanceMinor, r.currency))}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(due)}</td>
      </tr>`;
    })
    .join('');

  const html = `
    <p>Pending client payments for <strong>${escapeHtml(companyName)}</strong>:</p>
    <table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">
      <thead>
        <tr style="background:#f8fafc;">
          <th style="padding:6px 10px;text-align:left;border-bottom:1px solid #cbd5e1;">Invoice</th>
          <th style="padding:6px 10px;text-align:left;border-bottom:1px solid #cbd5e1;">Client</th>
          <th style="padding:6px 10px;text-align:right;border-bottom:1px solid #cbd5e1;">Balance Due</th>
          <th style="padding:6px 10px;text-align:left;border-bottom:1px solid #cbd5e1;">Status</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `.trim();

  return {
    from: settings.emailFrom?.trim() || '',
    to,
    subject,
    text: lines.join('\n'),
    html,
  };
}

export async function postEmail(endpointUrl: string, payload: EmailPayload): Promise<void> {
  const res = await fetch(endpointUrl.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Email request failed (${res.status})`);
  }
}

function assertEmailReady(settings: AppSettings, to: string[], missingMsg: string) {
  if (!settings.emailEndpointUrl?.trim()) throw new Error('Email endpoint URL is not configured in Settings → Email & reminders.');
  if (!settings.emailFrom?.trim()) throw new Error('Sender "From" email is not configured in Settings → Email & reminders.');
  if (to.length === 0) throw new Error(missingMsg);
}

export async function sendInvoiceEmail(doc: DocumentRecord, payments: Payment[], settings: AppSettings): Promise<void> {
  assertEmailReady(settings, doc.client.email.trim() ? [doc.client.email.trim()] : [], 'Client email address is missing on this invoice.');
  const { pdf, filename } = await buildDocumentPdf(doc, payments, settings.branding);
  const base64 = await blobToBase64(pdf.output('blob'));
  const payload = buildInvoiceEmailPayload(doc, payments, settings, base64, filename);
  await postEmail(settings.emailEndpointUrl!, payload);
}

export async function sendClientPaymentReminder(doc: DocumentRecord, payments: Payment[], settings: AppSettings): Promise<void> {
  assertEmailReady(settings, doc.client.email.trim() ? [doc.client.email.trim()] : [], 'Client email address is missing on this invoice.');
  const { pdf, filename } = await buildDocumentPdf(doc, payments, settings.branding);
  const base64 = await blobToBase64(pdf.output('blob'));
  const payload = buildClientReminderPayload(doc, payments, settings, base64, filename);
  await postEmail(settings.emailEndpointUrl!, payload);
}

export async function sendTeamPaymentReminder(
  reminders: PendingPaymentReminder[],
  settings: AppSettings,
  company?: CompanyProfile | null,
): Promise<void> {
  const to = parseEmailList(settings.teamReminderEmails);
  assertEmailReady(settings, to, 'Add at least one team email in Settings → Email & reminders.');
  if (reminders.length === 0) throw new Error('There are no pending client payments to remind about.');
  const payload = buildTeamReminderPayload(reminders, settings, company);
  await postEmail(settings.emailEndpointUrl!, payload);
}
