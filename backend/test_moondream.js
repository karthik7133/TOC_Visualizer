const fs = require('fs');

async function test() {
  const imagePath = 'C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png';
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Image = imageBuffer.toString('base64');

  const prompt = `Look at this finite automaton diagram carefully. You are an expert at reading state machines. 

First, think step-by-step and write a short description:
1. Identify the start state (the one with an incoming arrow from nowhere).
2. Identify the final state(s) (the ones with double circles).
3. Trace every arrow from its tail (origin state) to its head (destination state) and read its label. If an arrow has multiple labels like "a, b", treat it as separate transitions for "a" and "b".

After your analysis, output ONLY a JSON object with these fields:
- "states": array of state names (e.g. ["q1","q2","q3"])
- "alphabet": array of input symbols (e.g. ["a","b"])
- "transitions": array of objects with "from", "to", "label"
- "start_state": the start state name
- "final_states": array of accepting state names

Example JSON:
{"states":["q1","q2"],"alphabet":["a"],"transitions":[{"from":"q1","to":"q2","label":"a"}],"start_state":"q1","final_states":["q1"]}`;

  console.log('Testing moondream with REST API...');
  try {
    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'moondream',
        stream: false,
        messages: [{ role: 'user', content: prompt, images: [base64Image] }]
      }),
    });
    const json = await res.json();
    console.log('Raw output:', json.message?.content);
  } catch(e) {
    console.error('FAILED:', e.message);
  }
}

test();
