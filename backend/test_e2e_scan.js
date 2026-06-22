/**
 * End-to-end test: POST an image to the running backend /api/scan-image
 * and validate the response structure.
 */
const fs   = require('fs');
const path = require('path');
const http = require('http');

const IMAGE_PATH = 'C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png';
const ENDPOINT   = 'http://localhost:3001/api/scan-image';

async function main() {
  console.log('\n====== scan-image E2E Test ======\n');

  if (!fs.existsSync(IMAGE_PATH)) {
    console.error('❌ Test image not found:', IMAGE_PATH);
    process.exit(1);
  }

  const imageBuffer = fs.readFileSync(IMAGE_PATH);
  console.log(`✅ Image loaded: ${(imageBuffer.length / 1024).toFixed(1)} KB`);

  // Build multipart/form-data manually
  const boundary = '----FormBoundary' + Date.now();
  const filename  = path.basename(IMAGE_PATH);

  const header = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="image"; filename="${filename}"\r\n` +
    `Content-Type: image/png\r\n\r\n`
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  const body   = Buffer.concat([header, imageBuffer, footer]);

  console.log(`📤 Sending to ${ENDPOINT} ...`);
  console.log('   (qwen3-vl:2b may take 30-90s on first load)\n');

  const startMs = Date.now();

  const data = await new Promise((resolve, reject) => {
    const url  = new URL(ENDPOINT);
    const req  = http.request({
      hostname: url.hostname,
      port:     url.port || 80,
      path:     url.pathname,
      method:   'POST',
      headers: {
        'Content-Type':   `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length,
      },
      timeout: 300_000,
    }, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        console.log(`HTTP ${res.statusCode} (${Date.now() - startMs}ms)`);
        try { resolve(JSON.parse(raw)); }
        catch { reject(new Error('Non-JSON response: ' + raw.slice(0, 300))); }
      });
    });
    req.on('error',   reject);
    req.on('timeout', () => reject(new Error('Request timed out after 5 min')));
    req.write(body);
    req.end();
  });

  // ── Validate response ───────────────────────────────────────────────────────
  console.log('\n====== Raw Response ======');
  console.log(JSON.stringify(data, null, 2).slice(0, 2000));
  console.log('');

  if (data.error) {
    console.error('❌ Server returned error:', data.error);
    process.exit(1);
  }

  const a = data.automaton;
  const checks = [
    ['automaton exists',              !!a],
    ['states is array',               Array.isArray(a?.states)],
    ['states not empty',              (a?.states?.length ?? 0) > 0],
    ['transitions is object',         a?.transitions && typeof a.transitions === 'object'],
    ['startState set',                !!a?.startState],
    ['acceptStates/finalStates exists', Array.isArray(a?.acceptStates) || Array.isArray(a?.finalStates)],
    ['hasEpsilon is boolean',         typeof data.hasEpsilon === 'boolean'],
  ];

  console.log('====== Validation ======');
  let passed = 0;
  for (const [label, ok] of checks) {
    console.log(ok ? `  ✅ ${label}` : `  ❌ ${label}`);
    if (ok) passed++;
  }

  console.log(`\n${passed}/${checks.length} checks passed`);
  console.log(`\nSummary: ${a?.states?.length} states, hasEpsilon=${data.hasEpsilon}`);
  console.log(`States: [${a?.states?.join(', ')}]`);
  console.log(`Start: ${a?.startState}   Finals: [${a?.finalStates?.join(', ')}]`);
  console.log('=========================\n');

  process.exit(passed === checks.length ? 0 : 1);
}

main().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
