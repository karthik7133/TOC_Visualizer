const BASE = 'http://localhost:3001/api';

const PROMPTS = [
  // Deterministic (no AI)
  { label: 'Palindromes {a,b}',        input: 'PDA for palindromes over {a,b}' },
  { label: 'Palindromes {0,1}',        input: 'PDA for palindromes over {0,1}' },
  { label: 'ww^R {a,b}',              input: 'PDA for ww^R where w is in {a,b}*' },
  { label: 'a^n b^n n>=1',            input: 'PDA for L={a^n b^n | n>=1}' },
  { label: 'a^n b^n n>=0',            input: 'PDA for L={a^n b^n | n>=0}' },
  { label: 'a^n b^2n',               input: 'PDA for L={a^n b^2n | n>=1}' },
  { label: 'a^2n b^n',               input: 'PDA for L={a^2n b^n | n>=1}' },
  { label: 'a^n b^n c^m',            input: 'PDA for L={a^n b^n c^m | n>=1, m>=0}' },
  { label: 'a^n b^m c^n',            input: 'PDA for L={a^n b^m c^n | n>=0, m>=0}' },
  { label: 'a^n b^m c^(n+m)',        input: 'PDA for L={a^n b^m c^(n+m) | n,m>=0}' },
  { label: 'a^n b^n c^m d^m',        input: 'PDA for L={a^n b^n c^m d^m | n,m>=1}' },
  { label: 'equal number of as and bs', input: 'PDA for equal number of as and bs' },
  { label: 'more as than bs',         input: 'PDA for strings with more as than bs' },
  { label: 'n >= m',                  input: 'PDA for L={a^n b^m | n>=m}' },
  { label: 'balanced parens',         input: 'PDA for balanced parentheses' },
  { label: 'balanced square brackets', input: 'PDA for balanced square brackets' },
  // AI fallback
  { label: '[AI] a^n b^m c^n d^m',   input: 'PDA for L={a^n b^m c^n d^m | n,m>=1}' },
];

interface Entry { topOfStack:string; targetState:string; pushSymbols:string[]; }

async function test(label: string, input: string, i: number) {
  console.log(`\n${'─'.repeat(65)}`);
  console.log(`[${i+1}/${PROMPTS.length}] ${label}`);
  console.log(`  "${input}"`);
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({inputType:'natural-language',machineType:'PDA',input})});
    const elapsed = ((Date.now()-t0)/1000).toFixed(1);
    const j = await r.json() as {automaton?:{type:string;states:string[];alphabet:string[];stackAlphabet?:string[];startState:string;acceptStates:string[];transitions:Record<string,Record<string,Entry[]>>};error?:string};
    if (!r.ok||j.error){console.log(`  ❌ ERROR (${elapsed}s): ${j.error}`);return;}
    const a=j.automaton!;
    console.log(`  ✅ (${elapsed}s)  states=[${a.states}]  Σ=[${a.alphabet}]  Γ=[${a.stackAlphabet??[]}]  accept=[${a.acceptStates}]`);
    for(const [st,syms] of Object.entries(a.transitions))
      for(const [sym,es] of Object.entries(syms))
        for(const e of es)
          console.log(`    (${st}, ${sym}, ${e.topOfStack}) → (${e.targetState}, ${e.pushSymbols.length?e.pushSymbols.join(''):'ε'})`);
  } catch(e){ console.log(`  ❌ FETCH ERROR: ${(e as Error).message}`); }
}

async function main(){
  console.log('='.repeat(65));
  console.log('  PDA Test Suite — All Patterns');
  console.log('='.repeat(65));
  for(let i=0;i<PROMPTS.length;i++){
    await test(PROMPTS[i].label,PROMPTS[i].input,i);
    if(PROMPTS[i].label.startsWith('[AI]')&&i<PROMPTS.length-1)
      await new Promise(r=>setTimeout(r,2000));
  }
  console.log('\n'+'='.repeat(65)+'\n  Done.\n'+'='.repeat(65));
}
main().catch(console.error);
