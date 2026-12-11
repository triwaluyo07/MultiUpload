// Helper kecil untuk request JSON + pesan error yang jelas.
async function request(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const msg =
      body?.error?.message ||
      body?.error_description ||
      (typeof body?.error === 'string' ? body.error : null) ||
      body?.debug_info?.message ||
      body?.raw ||
      res.statusText ||
      JSON.stringify(body);
    const code = typeof body?.error?.code === 'string' && body.error.code !== 'ok' ? ` [${body.error.code}]` : '';
    const err = new Error(`HTTP ${res.status}${code}: ${String(msg).slice(0, 400)}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return { res, body };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { request, sleep };
