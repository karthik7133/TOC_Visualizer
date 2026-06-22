/**
 * Test Script: Regex → NFA → DFA → Minimized DFA
 * Run with:  npx ts-node src/test-regex.ts
 */

import { regexToNFA }  from './core/dfa-nfa/thompson';
import { nfaToDFA }    from './core/dfa-nfa/subset';
import { minimizeDFA } from './core/dfa-nfa/hopcroft';

// ─── Pretty Printer ───────────────────────────────────────────────────────────

function printSeparator(title: string) {
  console.log('\n' + '═'.repeat(60));
  console.log(`  ${title}`);
  console.log('═'.repeat(60));
}

function printNFA(label: string, nfa: ReturnType<typeof regexToNFA>) {
  printSeparator(label);
  console.log(`  States      : [${nfa.states.join(', ')}]`);
  console.log(`  Alphabet    : [${nfa.alphabet.join(', ')}]`);
  console.log(`  Start       :  ${nfa.startState}`);
  console.log(`  Accept      : [${nfa.acceptStates.join(', ')}]`);
  console.log('\n  Transition Table:');
  const allSyms = [...nfa.alphabet, 'ε'];
  const colW = 18;
  const header = '  State'.padEnd(12) + allSyms.map(s => s.padEnd(colW)).join('');
  console.log(header);
  console.log('  ' + '─'.repeat(header.length - 2));
  for (const state of nfa.states) {
    const row = `  ${state}`.padEnd(12) +
      allSyms.map(sym => {
        const key  = sym === 'ε' ? '' : sym;
        const dsts = nfa.transitions[state]?.[key] ?? [];
        return (dsts.length ? `{${dsts.join(',')}}` : '∅').padEnd(colW);
      }).join('');
    const marker = nfa.acceptStates.includes(state) ? ' ←ACCEPT' : '';
    const start  = state === nfa.startState          ? '→'        : ' ';
    console.log(`${start}${row}${marker}`);
  }
}

function printDFA(label: string, dfa: ReturnType<typeof nfaToDFA>) {
  printSeparator(label);
  console.log(`  States      : [${dfa.states.join(', ')}]`);
  console.log(`  Alphabet    : [${dfa.alphabet.join(', ')}]`);
  console.log(`  Start       :  ${dfa.startState}`);
  console.log(`  Accept      : [${dfa.acceptStates.join(', ')}]`);
  console.log('\n  Transition Table:');
  const colW = 12;
  const header = '  State'.padEnd(12) + dfa.alphabet.map(s => s.padEnd(colW)).join('');
  console.log(header);
  console.log('  ' + '─'.repeat(header.length - 2));
  for (const state of dfa.states) {
    const row = `  ${state}`.padEnd(12) +
      dfa.alphabet.map(sym => {
        const dst = (dfa.transitions as Record<string, Record<string, string>>)[state]?.[sym];
        return (dst ?? '∅').padEnd(colW);
      }).join('');
    const marker = dfa.acceptStates.includes(state) ? ' ←ACCEPT' : '';
    const start  = state === dfa.startState          ? '→'        : ' ';
    console.log(`${start}${row}${marker}`);
  }
}

function printEdgeList(label: string, dfa: ReturnType<typeof nfaToDFA>) {
  printSeparator(`${label} — Edge List (for graph rendering)`);
  const trans = dfa.transitions as Record<string, Record<string, string>>;
  for (const from of dfa.states) {
    for (const sym of dfa.alphabet) {
      const to = trans[from]?.[sym];
      if (to) console.log(`    ${from}  --[${sym}]-->  ${to}`);
    }
  }
}

// ─── Run Tests ────────────────────────────────────────────────────────────────

const TEST_CASES: { regex: string; desc: string }[] = [
  { regex: 'ab',          desc: 'Simple concatenation: ab'           },
  { regex: 'a|b',         desc: 'Alternation: a or b'                },
  { regex: 'a*',          desc: 'Kleene star: zero or more a'        },
  { regex: '(a|b)*abb',   desc: 'Classic: (a|b)*abb  (DFA textbook)' },
  { regex: '(0|1)*00',    desc: 'Binary strings ending in 00'        },
];

for (const { regex, desc } of TEST_CASES) {
  console.log(`\n\n${'#'.repeat(60)}`);
  console.log(`  REGEX: "${regex}"   →  ${desc}`);
  console.log(`${'#'.repeat(60)}`);

  try {
    // Step 1: Thompson's Construction
    const nfa = regexToNFA(regex);
    printNFA('Step 1 — NFA (Thompson\'s Construction)', nfa);

    // Step 2: Subset Construction
    const dfa = nfaToDFA(nfa);
    printDFA('Step 2 — DFA (Subset Construction)', dfa);
    printEdgeList('Step 2', dfa);

    // Step 3: Hopcroft Minimization
    const minDFA = minimizeDFA(dfa);
    printDFA('Step 3 — Minimized DFA (Hopcroft)', minDFA);
    printEdgeList('Step 3', minDFA);

    // Quick sanity check
    console.log(`\n  ✅  Pipeline completed without errors.`);
    console.log(`      NFA states: ${nfa.states.length}  |  DFA states: ${dfa.states.length}  |  Min-DFA states: ${minDFA.states.length}`);

  } catch (e) {
    console.error(`\n  ❌  ERROR on regex "${regex}":`, e);
  }
}

console.log('\n\n' + '═'.repeat(60));
console.log('  All tests done.');
console.log('═'.repeat(60) + '\n');
