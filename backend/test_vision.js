const { Ollama } = require('ollama');
const fs = require('fs');
const path = require('path');

async function test() {
  const ollama = new Ollama({ host: 'http://127.0.0.1:11434' });

  // Create a tiny test image - just a white square encoded as base64
  // We'll use a real small image if available, otherwise a placeholder
  const testBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  console.log('Testing qwen3-vl:2b with a simple text prompt (no image)...');
  
  try {
    // Test 1: Simple text only
    const r1 = await ollama.chat({
      model: 'qwen3-vl:2b',
      messages: [{ role: 'user', content: 'Say hello in JSON: {"hello": "world"}' }],
      stream: false,
    });
    console.log('Text-only response:', JSON.stringify(r1.message.content));
  } catch(e) {
    console.error('Text-only failed:', e.message);
  }

  console.log('\nTesting with image...');
  try {
    // Test 2: With image
    const r2 = await ollama.chat({
      model: 'qwen3-vl:2b',
      messages: [{
        role: 'user',
        content: 'What do you see in this image? Reply in one sentence.',
        images: [testBase64]
      }],
      stream: false,
    });
    console.log('Image response:', JSON.stringify(r2.message.content));
  } catch(e) {
    console.error('Image test failed:', e.message);
  }
}

test().catch(console.error);
