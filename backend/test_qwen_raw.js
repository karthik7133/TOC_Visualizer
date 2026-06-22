/**
 * Test qwen3-vl:2b directly from Node (mimicking exactly what vision.service.ts does)
 * - reads raw image buffer (no compression) and passes as base64
 */
const fs = require('fs');

const imagePath = 'C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png';
const imageBuffer = fs.readFileSync(imagePath);
const cleanBase64 = imageBuffer.toString('base64');   // raw, no data: prefix

console.log('base64 length:', cleanBase64.length);
console.log('approx MB:', (cleanBase64.length / 1024 / 1024).toFixed(2));

const prompt = `You are an expert at reading finite automaton diagrams.

Carefully analyze this diagram and answer in EXACTLY this format (no JSON, no braces):
STATES: list every state name separated by commas
START: the single start state (has an incoming arrow from nowhere)
FINALS: list every accept/final state (drawn with double circles) separated by commas
ALPHABET: list every input symbol separated by commas, use eps for epsilon
TRANSITIONS:
FROM-LABEL->TO
(one per line, include self-loops, if arrow has labels a,b write two lines)

Example output:
STATES: q1, q2, q3
START: q1
FINALS: q1
ALPHABET: a, b, eps
TRANSITIONS:
q1-b->q2
q2-a->q2

Now analyze the diagram:`;

console.log('\nCalling qwen3-vl:2b with raw (uncompressed) base64...');
const t = Date.now();

fetch('http://127.0.0.1:11434/api/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'qwen3-vl:2b',
    stream: false,
    messages: [{ role: 'user', content: prompt, images: [cleanBase64] }]
  })
}).then(r => r.json()).then(d => {
  console.log(`\nTime: ${Date.now()-t}ms`);
  console.log('eval_count        :', d.eval_count);
  console.log('prompt_eval_count :', d.prompt_eval_count);
  console.log('done_reason       :', d.done_reason);
  const content = d.message?.content ?? '';
  console.log('content length    :', content.length);
  console.log('content           :', content.slice(0, 500) || '(EMPTY)');
}).catch(e => console.error('ERROR:', e.message));
