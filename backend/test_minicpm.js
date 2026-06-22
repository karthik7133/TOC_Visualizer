const { Ollama } = require('ollama');
const fs = require('fs');

async function test() {
  const ollama = new Ollama({ host: 'http://127.0.0.1:11434' });

  const imagePath = 'C:\\Users\\chipi\\.gemini\\antigravity\\brain\\bb9e92e8-5292-4a67-9073-7b8f724bea11\\test_automaton_1782029634134.png';
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Image = imageBuffer.toString('base64');

  console.log('=== Test 1: Text only ===');
  try {
    const r = await ollama.chat({
      model: 'minicpm-v4.6:1b',
      messages: [{ role: 'user', content: 'Say hello' }],
      stream: false,
    });
    console.log('Response:', r.message.content);
  } catch(e) { console.error('FAILED:', e.message); }

  console.log('\n=== Test 2: Image description ===');
  try {
    const r = await ollama.chat({
      model: 'minicpm-v4.6:1b',
      messages: [{ role: 'user', content: 'What do you see in this image?', images: [base64Image] }],
      stream: false,
    });
    console.log('Response:', r.message.content);
  } catch(e) { console.error('FAILED:', e.message); }
}

test().catch(console.error);
