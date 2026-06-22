const fs = require('fs');
const img = fs.readFileSync('C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png').toString('base64');

const prompt = `You are an expert at reading finite automaton diagrams. Extract this diagram as JSON with fields: states (array), alphabet (array), transitions (array of {from,to,label}), start_state (string), final_states (array). Return ONLY the JSON object. Example: {"states":["q0","q1"],"alphabet":["a"],"transitions":[{"from":"q0","to":"q1","label":"a"}],"start_state":"q0","final_states":["q1"]}`;

console.log('Testing qwen3-vl:2b with JSON-focused prompt...');
fetch('http://127.0.0.1:11434/api/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'qwen3-vl:2b',
    stream: false,
    messages: [{ role: 'user', content: prompt, images: [img] }]
  })
}).then(r => r.json()).then(d => {
  console.log('RESPONSE KEYS:', Object.keys(d));
  const content = d.message?.content ?? '';
  console.log('CONTENT LENGTH:', content.length);
  console.log('CONTENT (first 1000):', content.slice(0, 1000));

  // Try parse
  const start = content.indexOf('{');
  const end   = content.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(content.slice(start, end + 1));
      console.log('\n=== PARSED OK ===');
      console.log('States:', parsed.states);
      console.log('Transitions:', parsed.transitions?.length ?? 0);
      console.log('Start:', parsed.start_state);
      console.log('Finals:', parsed.final_states);
    } catch(e) {
      console.log('\n=== PARSE FAILED:', e.message, '===');
    }
  } else {
    console.log('\nNo JSON found in response');
  }
}).catch(e => console.error('ERROR:', e.message));
