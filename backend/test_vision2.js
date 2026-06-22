const { Ollama } = require('ollama');
const fs = require('fs');

async function test() {
  const ollama = new Ollama({ host: 'http://127.0.0.1:11434' });

  // Read the test image
  const imagePath = 'C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png';
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Image = imageBuffer.toString('base64');

  const prompt = `Look at this finite automaton diagram. Extract and return ONLY a JSON object with these fields:
- "states": array of state names (e.g. ["q0","q1","q2"])
- "alphabet": array of input symbols (e.g. ["a","b"])
- "transitions": array of objects with "from", "to", "label" (use "eps" for epsilon/λ transitions)
- "start_state": the start state name
- "final_states": array of accepting state names

Return only the JSON. No explanation. Example:
{"states":["q0","q1"],"alphabet":["a"],"transitions":[{"from":"q0","to":"q1","label":"a"}],"start_state":"q0","final_states":["q1"]}`;

  console.log('Sending to qwen3-vl:2b...\n');
  try {
    const response = await ollama.chat({
      model: 'minicpm-v4.6:1b',
      messages: [{ role: 'user', content: prompt, images: [base64Image] }],
      options: { temperature: 0.0, top_p: 0.1, num_predict: 1024, think: false },
      stream: false,
    });

    const raw = response.message.content;
    console.log('=== RAW RESPONSE ===');
    console.log(raw);
    console.log('=== END ===\n');

    // Try to parse JSON
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start !== -1 && end !== -1) {
      const json = raw.slice(start, end + 1);
      const parsed = JSON.parse(json);
      console.log('=== PARSED JSON ===');
      console.log(JSON.stringify(parsed, null, 2));
    } else {
      console.log('No JSON found in response!');
    }
  } catch(e) {
    console.error('Error:', e.message);
  }
}

test();
