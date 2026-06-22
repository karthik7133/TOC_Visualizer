/**
 * Diagnose qwen3-vl:2b: test progressively more complex prompts
 * to find where it starts returning empty content.
 */
const fs = require('fs');
const img = fs.readFileSync('C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png').toString('base64');

async function ask(label, prompt, extraBody = {}) {
  console.log(`\n[TEST] ${label}`);
  const t = Date.now();
  const r = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen3-vl:2b',
      stream: false,
      messages: [{ role: 'user', content: prompt, images: [img] }],
      ...extraBody
    })
  });
  const d = await r.json();
  const content = d.message?.content ?? '';
  console.log(`  eval_count : ${d.eval_count ?? 'n/a'}`);
  console.log(`  time       : ${Date.now()-t}ms`);
  console.log(`  content    : ${content.length === 0 ? '(EMPTY)' : content.slice(0, 300)}`);
  return content;
}

(async () => {
  // Test 1: ultra-simple
  await ask('Ultra-simple', 'Describe this image in one sentence.');

  // Test 2: ask for states only
  await ask('States only', 'What are the state names in this automaton? List them comma-separated.');

  // Test 3: ask for JSON with minimal example
  await ask('Minimal JSON', 'List the states and transitions of this automaton as JSON: {"states":[],"transitions":[]}');

  // Test 4: /api/generate instead of /api/chat
  console.log('\n[TEST] Using /api/generate endpoint');
  const t = Date.now();
  const r = await fetch('http://127.0.0.1:11434/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen3-vl:2b',
      stream: false,
      prompt: 'List states and transitions as JSON: {"states":[],"transitions":[]}',
      images: [img]
    })
  });
  const d = await r.json();
  console.log(`  eval_count : ${d.eval_count ?? 'n/a'}`);
  console.log(`  time       : ${Date.now()-t}ms`);
  console.log(`  response   : ${(d.response ?? '').slice(0, 300) || '(EMPTY)'}`);

  // Test 5: chat with think:false in options
  await ask('think:false option', 'What states are in this automaton?', { options: { think: false } });

  // Test 6: full JSON prompt with think:false
  await ask('Full JSON + think:false',
    'Extract this automaton as JSON with fields states, alphabet, transitions (array of {from,to,label}), start_state, final_states. Return only JSON.',
    { options: { think: false } }
  );

  console.log('\nDone.');
})().catch(e => console.error('Fatal:', e.message));
