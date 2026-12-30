// Serverless email relay for Software Invoice Studio (Vercel / Node-compatible).
// Keeps RESEND_API_KEY on the server and forwards email + PDF attachment payloads to Resend.

interface Req {
  method?: string;
  body?: unknown;
}

interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
  end(): void;
}

interface EmailAttachment {
  filename: string;
  content: string; // base64
}

interface EmailPayload {
  from?: string;
  to?: string | string[];
  subject?: string;
  html?: string;
  text?: string;
  attachments?: EmailAttachment[];
}

export default async function handler(req: Req, res: Res) {
  const origin = process.env.EMAIL_ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: 'RESEND_API_KEY is not configured on the server.' });
    return;
  }

  const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as EmailPayload | undefined;
  const from = body?.from?.trim();
  const to = Array.isArray(body?.to) ? body.to : body?.to ? [body.to] : [];
  const subject = body?.subject?.trim();

  if (!from || to.length === 0 || !subject || (!body?.html && !body?.text)) {
    res.status(400).json({ error: 'Missing required fields: from, to, subject, and html or text.' });
    return;
  }

  const resendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to,
      subject,
      html: body?.html,
      text: body?.text,
      attachments: body?.attachments,
    }),
  });

  const data = await resendRes.json().catch(() => ({}));
  if (!resendRes.ok) {
    res.status(resendRes.status).json({ error: (data as { message?: string }).message || 'Resend API error', details: data });
    return;
  }

  res.status(200).json(data);
}
