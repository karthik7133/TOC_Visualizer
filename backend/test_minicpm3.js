const fs = require('fs');

async function test() {
  const imagePath = 'C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png';
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Image = imageBuffer.toString('base64');

  const prompt = `Look at this finite automaton diagram. Extract and return ONLY a JSON object with these fields:
- "states": array of state names (e.g. ["q0","q1","q2"])
- "alphabet": array of input symbols (e.g. ["a","b"])
- "transitions": array of objects with "from", "to", "label" (use "eps" for epsilon/lambda transitions)
- "start_state": the start state name
- "final_states": array of accepting state names

Return only the JSON. No explanation. Example:
{"states":["q0","q1"],"alphabet":["a"],"transitions":[{"from":"q0","to":"q1","label":"a"}],"start_state":"q0","final_states":["q1"]}`;

  console.log('Sending request to minicpm with format: "json"...');
  try {
    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'minicpm-v4.6:1b',
        stream: false,
        messages: [{ role: 'user', content: prompt, images: [base64Image] }],
        format: 'json'
      }),
    });
    const json = await res.json();
    console.log('Raw output:', json.message.content);
    JSON.parse(json.message.content);
    console.log('JSON Parse SUCCESS!');
  } catch(e) {
    console.error('FAILED:', e.message);
  }
}

test();
