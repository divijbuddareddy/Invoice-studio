// Lightweight Node HTTP server for Render (or any Node host) to relay emails via Resend.
// Set RESEND_API_KEY (and optionally EMAIL_ALLOWED_ORIGIN) in environment variables.

import http from 'node:http';

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_ORIGIN = process.env.EMAIL_ALLOWED_ORIGIN || '*';

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, data) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 15 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const path = (req.url || '/').split('?')[0];

  if (req.method === 'OPTIONS') {
    setCors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && (path === '/' || path === '/health')) {
    sendJson(res, 200, { ok: true, service: 'invoice-studio-email-relay' });
    return;
  }

  if (path !== '/api/send-email') {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    sendJson(res, 500, { error: 'RESEND_API_KEY is not configured on the server.' });
    return;
  }

  let body;
  try {
    const raw = await readBody(req);
    body = raw ? JSON.parse(raw) : {};
  } catch (e) {
    sendJson(res, 400, { error: e instanceof Error ? e.message : 'Invalid JSON body' });
    return;
  }

  const from = typeof body?.from === 'string' ? body.from.trim() : '';
  const to = Array.isArray(body?.to) ? body.to : body?.to ? [body.to] : [];
  const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';

  if (!from || to.length === 0 || !subject || (!body?.html && !body?.text)) {
    sendJson(res, 400, { error: 'Missing required fields: from, to, subject, and html or text.' });
    return;
  }

  try {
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
        html: body.html,
        text: body.text,
        attachments: body.attachments,
      }),
    });

    const data = await resendRes.json().catch(() => ({}));
    if (!resendRes.ok) {
      sendJson(res, resendRes.status, { error: data?.message || 'Resend API error', details: data });
      return;
    }
    sendJson(res, 200, data);
  } catch (e) {
    sendJson(res, 502, { error: e instanceof Error ? e.message : 'Failed to reach Resend API' });
  }
});

server.listen(PORT, () => {
  console.log(`Invoice Studio email relay listening on port ${PORT}`);
});
