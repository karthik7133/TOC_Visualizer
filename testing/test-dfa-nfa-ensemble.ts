/**
 * test-dfa-nfa-ensemble.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Tests DFA / NFA generation across:
 *   1. Direct regex inputs  (always 100% correct — deterministic pipeline)
 *   2. Natural-language descriptions — per model + ensemble
 *   3. Acceptance / rejection simulation for every generated automaton
 *
 * Run: npx ts-node testing/test-dfa-nfa-ensemble.ts
 */

import * as dotenv from 'dotenv';
dotenv.config();

// ─── Inline Thompson / Subset / Hopcroft (re-use backend core) ───────────────
import { regexToNFA }  from '../backend/src/core/dfa-nfa/thompson';
import { nfaToDFA }    from '../backend/src/core/dfa-nfa/subset';
import { minimizeDFA } from '../backend/src/core/dfa-nfa/hopcroft';
import { enforceDeadState, dfaToNFA } from '../backend/src/core/dfa-nfa/complete';
import { DFASchema, NFASchema, AutomatonType } from '../backend/src/interfaces/schema.interface';
import { ENSEMBLE_MODELS, EnsembleOllamaClient } from '../backend/src/config/ollama.config';

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434';
const ensemble = new EnsembleOllamaClient();

// ─── Colour helpers ───────────────────────────────────────────────────────────
const green  = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red    = (s: string) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const cyan   = (s: string) => `\x1b[36m${s}\x1b[0m`;
const bold   = (s: string) => `\x1b[1m${s}\x1b[0m`;

// ─── DFA / NFA simulators (local, no backend HTTP) ───────────────────────────
function simulateDFA(dfa: DFASchema, input: string): boolean {
  let state = dfa.startState;
  for (const sym of input) {
    const next = dfa.transitions[state]?.[sym];
    if (!next) return false;
    state = next;
  }
  return dfa.acceptStates.includes(state);
}

function epsClosure(states: Set<string>, trans: NFASchema['transitions']): Set<string> {
  const cl = new Set(states); const q = [...states];
  while (q.length) { const s = q.pop()!; for (const t of (trans[s]?.[''] ?? [])) if (!cl.has(t)) { cl.add(t); q.push(t); } }
  return cl;
}

function simulateNFA(nfa: NFASchema, input: string): boolean {
  let cur = epsClosure(new Set([nfa.startState]), nfa.transitions);
  for (const sym of input) {
    const nxt = new Set<string>();
    for (const s of cur) for (const t of (nfa.transitions[s]?.[sym] ?? [])) nxt.add(t);
    cur = epsClosure(nxt, nfa.transitions);
    if (cur.size === 0) return false;
  }
  return [...cur].some(s => nfa.acceptStates.includes(s));
}

// ─── Single-model regex fetch ─────────────────────────────────────────────────
async function fetchRegexFromModel(model: string, description: string): Promise<string | null> {
  const REGEX_PROMPT = `You are an automata theory expert.
Your ONLY job: given a natural language description of a formal language, output a JSON object with TWO fields:
  1. "regex": the correct regular expression for the language
  2. "alphabet": an array of the alphabet symbols

RULES:
- Output ONLY a valid JSON object: {"regex": "...", "alphabet": ["...", "..."]}
- No explanation, no markdown, no code fences.
- Regex operators ONLY: | (union), * (Kleene star), + (one or more), ? (zero or one), () for grouping.
- Use "e" for epsilon if needed.

Now give ONLY the JSON for:`;

  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        system: REGEX_PROMPT,
        prompt: description,
        format: 'json',
        stream: false,
        options: { temperature: 0.05, top_p: 0.9, num_predict: 256 },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json() as { response: string };
    const parsed = JSON.parse(data.response.trim()) as { regex?: string };
    const regex = (parsed.regex ?? '').trim();
    return (!regex || regex.toUpperCase() === 'NONREGULAR' || regex.length > 300) ? null : regex;
  } catch {
    return null;
  }
}

// ─── Test Case Definitions ────────────────────────────────────────────────────
interface RegexTestCase {
  id: string;
  label: string;
  regex: string;
  machineType: 'DFA' | 'NFA';
  accept: string[];   // must be accepted
  reject: string[];   // must be rejected
}

interface NLTestCase {
  id: string;
  label: string;
  description: string;
  machineType: 'DFA' | 'NFA';
  expectedRegex: string;  // canonical correct regex (for reference)
  accept: string[];
  reject: string[];
}

const REGEX_CASES: RegexTestCase[] = [
  {
    id: 'R1', label: 'ends with ab', regex: '(a|b)*ab', machineType: 'DFA',
    accept: ['ab', 'aab', 'bab', 'aaab'],
    reject: ['', 'a', 'b', 'ba', 'aba'],
  },
  {
    id: 'R2', label: 'exactly one 1', regex: '0*10*', machineType: 'DFA',
    accept: ['1', '01', '10', '010', '0010'],
    reject: ['', '0', '11', '101', '001100'],
  },
  {
    id: 'R3', label: 'ends in 00', regex: '(0|1)*00', machineType: 'DFA',
    accept: ['00', '100', '000', '1100'],
    reject: ['', '0', '01', '10', '101'],
  },
  {
    id: 'R4', label: "a*b* (a's then b's)", regex: 'a*b*', machineType: 'NFA',
    accept: ['', 'a', 'b', 'ab', 'aabb', 'aaab'],
    reject: ['ba', 'aba', 'bab'],
  },
  {
    id: 'R5', label: 'starts and ends with 1', regex: '1(0|1)*1', machineType: 'NFA',
    accept: ['11', '101', '111', '1001', '10101'],
    reject: ['', '1', '0', '10', '01', '100'],
  },
  {
    id: 'R6', label: 'even number of a\'s', regex: 'b*(ab*ab*)*', machineType: 'DFA',
    accept: ['', 'b', 'aa', 'aabb', 'bab', 'abba'],
    reject: ['a', 'ab', 'ba', 'aaa', 'bba'],
  },
];

const NL_CASES: NLTestCase[] = [
  {
    id: 'N1', label: 'contains ab', machineType: 'DFA',
    description: 'strings over {a,b} that contain ab as a substring',
    expectedRegex: '(a|b)*ab(a|b)*',
    accept: ['ab', 'aab', 'abb', 'bab', 'abba'],
    reject: ['', 'a', 'b', 'ba', 'bba'],
  },
  {
    id: 'N2', label: 'binary ends in 00', machineType: 'DFA',
    description: 'binary strings ending in 00',
    expectedRegex: '(0|1)*00',
    accept: ['00', '100', '1100', '000'],
    reject: ['', '0', '01', '10', '11'],
  },
  {
    id: 'N3', label: 'starts with a ends with b', machineType: 'DFA',
    description: 'strings over {a,b} that start with a and end with b',
    expectedRegex: 'a(a|b)*b|ab',
    accept: ['ab', 'aab', 'abb', 'aabb'],
    reject: ['', 'a', 'b', 'ba', 'bab'],
  },
  {
    id: 'N4', label: 'even number of 0s', machineType: 'DFA',
    description: 'binary strings with an even number of 0s',
    expectedRegex: '(1*(01*01*)*)',
    accept: ['', '1', '00', '11', '1001', '0011'],
    reject: ['0', '10', '001', '100'],
  },
  {
    id: 'N5', label: 'starts with 1', machineType: 'DFA',
    description: 'binary strings that start with 1',
    expectedRegex: '1(0|1)*',
    accept: ['1', '10', '11', '100', '101'],
    reject: ['', '0', '01', '00'],
  },
  {
    id: 'N6', label: 'third symbol from end is a', machineType: 'NFA',
    description: 'strings over {a,b} where the third symbol from the end is a',
    expectedRegex: '(a|b)*a(a|b)(a|b)',
    accept: ['aaa', 'aab', 'aba', 'abb', 'baaa'],
    reject: ['', 'a', 'aa', 'bb', 'bbb'],
  },
  {
    id: 'N7', label: 'contains 01', machineType: 'NFA',
    description: 'binary strings containing 01 as a substring',
    expectedRegex: '(0|1)*01(0|1)*',
    accept: ['01', '001', '010', '101', '0011'],
    reject: ['', '0', '1', '10', '11', '00'],
  },
  {
    id: 'N8', label: 'no two consecutive a\'s', machineType: 'DFA',
    description: 'strings over {a,b} with no two consecutive a\'s',
    expectedRegex: 'b*(ab+)*a?',
    accept: ['', 'a', 'b', 'ab', 'ba', 'aba', 'bab', 'baba'],
    reject: ['aa', 'aab', 'baa', 'aaba'],
  },
];

// ─── Score tracking ───────────────────────────────────────────────────────────
interface ModelScore {
  model: string;
  nlCorrect: number;
  nlTotal: number;
  simCorrect: number;
  simTotal: number;
}

const scores: Record<string, ModelScore> = {};

function initScore(model: string) {
  if (!scores[model]) scores[model] = { model, nlCorrect: 0, nlTotal: 0, simCorrect: 0, simTotal: 0 };
}

// ─── Build automaton from regex ───────────────────────────────────────────────
function buildAutomaton(regex: string, machineType: 'DFA' | 'NFA', alphabet: string[]): DFASchema | NFASchema | null {
  try {
    const norm = regex.replace(/\bepsilon\b/gi, 'e').replace(/\bε\b/g, 'e');
    const nfaRaw = regexToNFA(norm);
    if (alphabet.length > 0) nfaRaw.alphabet = [...new Set([...nfaRaw.alphabet, ...alphabet])].sort();
    const minDFA = minimizeDFA(nfaToDFA(nfaRaw));
    if (machineType === 'NFA') return { ...dfaToNFA(minDFA), type: AutomatonType.NFA } as NFASchema;
    return enforceDeadState(minDFA);
  } catch {
    return null;
  }
}

// ─── Run simulation tests for an automaton ────────────────────────────────────
function runSimTests(
  automaton: DFASchema | NFASchema,
  accept: string[],
  reject: string[],
  label: string,
): { passed: number; total: number; failures: string[] } {
  let passed = 0;
  const total = accept.length + reject.length;
  const failures: string[] = [];

  for (const s of accept) {
    const result = automaton.type === AutomatonType.DFA
      ? simulateDFA(automaton as DFASchema, s)
      : simulateNFA(automaton as NFASchema, s);
    if (result) { passed++; }
    else { failures.push(`  ${red('✗')} "${s}" should be ${green('ACCEPTED')} but was REJECTED`); }
  }
  for (const s of reject) {
    const result = automaton.type === AutomatonType.DFA
      ? simulateDFA(automaton as DFASchema, s)
      : simulateNFA(automaton as NFASchema, s);
    if (!result) { passed++; }
    else { failures.push(`  ${red('✗')} "${s}" should be ${red('REJECTED')} but was ACCEPTED`); }
  }
  return { passed, total, failures };
}

// ─── Phase 1: Regex Tests (deterministic — no AI) ────────────────────────────
async function phase1_regexTests() {
  console.log(bold(cyan('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));
  console.log(bold(cyan('  PHASE 1: Direct Regex → DFA/NFA (deterministic pipeline)')));
  console.log(bold(cyan('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));

  let totalPass = 0, totalTests = 0;

  for (const tc of REGEX_CASES) {
    console.log(`\n${bold(`[${tc.id}]`)} ${tc.label}  (${tc.machineType})  regex: ${yellow(tc.regex)}`);
    const automaton = buildAutomaton(tc.regex, tc.machineType, []);
    if (!automaton) {
      console.log(red('  ✗ Failed to build automaton from regex'));
      totalTests += tc.accept.length + tc.reject.length;
      continue;
    }
    console.log(`  States: ${automaton.states.length}  Alphabet: [${automaton.alphabet.join(',')}]`);
    const { passed, total, failures } = runSimTests(automaton, tc.accept, tc.reject, tc.label);
    for (const f of failures) console.log(f);
    const allPass = passed === total;
    console.log(allPass ? green(`  ✓ ${passed}/${total} simulations passed`) : red(`  ✗ ${passed}/${total} simulations passed`));
    totalPass += passed; totalTests += total;
  }

  console.log(bold(`\nPhase 1 Total: ${totalPass}/${totalTests} — ${totalPass === totalTests ? green('ALL PASS') : red('SOME FAILED')}`));
  return { totalPass, totalTests };
}

// ─── Phase 2: Per-Model NL Tests ─────────────────────────────────────────────
async function phase2_perModelTests() {
  console.log(bold(cyan('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));
  console.log(bold(cyan('  PHASE 2: Natural Language → Regex (per-model scoring)')));
  console.log(bold(cyan('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));

  for (const model of ENSEMBLE_MODELS) {
    initScore(model);
    console.log(bold(`\n┌─ Model: ${cyan(model)} ─────────────────────────────────`));

    for (const tc of NL_CASES) {
      process.stdout.write(`│  [${tc.id}] ${tc.label} ... `);
      const t0 = Date.now();
      const regex = await fetchRegexFromModel(model, tc.description);
      const elapsed = Date.now() - t0;

      scores[model].nlTotal++;

      if (!regex) {
        console.log(red(`✗ No regex returned  (${elapsed}ms)`));
        scores[model].simTotal += tc.accept.length + tc.reject.length;
        continue;
      }

      const automaton = buildAutomaton(regex, tc.machineType, []);
      if (!automaton) {
        console.log(red(`✗ regex "${regex}" failed to compile  (${elapsed}ms)`));
        scores[model].simTotal += tc.accept.length + tc.reject.length;
        continue;
      }

      const { passed, total, failures } = runSimTests(automaton, tc.accept, tc.reject, tc.label);
      const nlOk = passed === total;
      if (nlOk) scores[model].nlCorrect++;
      scores[model].simCorrect += passed;
      scores[model].simTotal += total;

      const simTag = nlOk ? green(`${passed}/${total}✓`) : red(`${passed}/${total}✗`);
      console.log(`regex="${yellow(regex)}"  sim:${simTag}  (${elapsed}ms)`);
      for (const f of failures) console.log(`│     ${f}`);
    }

    const s = scores[model];
    console.log(`└─ Score: NL=${s.nlCorrect}/${s.nlTotal}  Sim=${s.simCorrect}/${s.simTotal}`);
  }
}

// ─── Phase 3: Ensemble Test ───────────────────────────────────────────────────
async function phase3_ensembleTests() {
  console.log(bold(cyan('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));
  console.log(bold(cyan('  PHASE 3: Ensemble (3-model majority vote) Testing')));
  console.log(bold(cyan('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));

  initScore('ensemble');
  let consensusCount = 0;

  for (const tc of NL_CASES) {
    console.log(`\n[${tc.id}] ${bold(tc.label)}  — "${tc.description}"`);
    const t0 = Date.now();
    const result = await ensemble.ensembleExtractRegex(tc.description);
    const elapsed = Date.now() - t0;

    scores['ensemble'].nlTotal++;

    if (!result) {
      console.log(red(`  ✗ All models failed  (${elapsed}ms)`));
      scores['ensemble'].simTotal += tc.accept.length + tc.reject.length;
      continue;
    }

    // Check consensus strength
    const votes = result.allResults.filter(r => r.regex?.replace(/\s+/g,'') === result.regex.replace(/\s+/g,'')).length;
    if (votes >= 2) { consensusCount++; console.log(green(`  ✅ Consensus (${votes}/3): winner=${result.winner}`)); }
    else { console.log(yellow(`  ⚠️  No consensus — primary fallback: winner=${result.winner}`)); }

    console.log(`  regex: ${yellow(result.regex)}  (${elapsed}ms)`);

    const automaton = buildAutomaton(result.regex, tc.machineType, result.alphabet);
    if (!automaton) {
      console.log(red('  ✗ Failed to compile automaton'));
      scores['ensemble'].simTotal += tc.accept.length + tc.reject.length;
      continue;
    }

    console.log(`  States: ${automaton.states.length}  Alphabet: [${automaton.alphabet.join(',')}]`);
    const { passed, total, failures } = runSimTests(automaton, tc.accept, tc.reject, tc.label);
    const ok = passed === total;
    if (ok) scores['ensemble'].nlCorrect++;
    scores['ensemble'].simCorrect += passed;
    scores['ensemble'].simTotal += total;

    for (const f of failures) console.log(f);
    console.log(ok ? green(`  ✓ ${passed}/${total} simulations passed`) : red(`  ✗ ${passed}/${total} simulations passed`));
  }

  console.log(bold(`\nEnsemble: Consensus rate=${consensusCount}/${NL_CASES.length}  NL=${scores['ensemble'].nlCorrect}/${scores['ensemble'].nlTotal}  Sim=${scores['ensemble'].simCorrect}/${scores['ensemble'].simTotal}`));
}

// ─── Phase 4: Final Scoring Table ────────────────────────────────────────────
function phase4_scoringTable(regexTotal: number) {
  console.log(bold(cyan('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));
  console.log(bold(cyan('  PHASE 4: Final Scoring Table & Winner Selection')));
  console.log(bold(cyan('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));

  console.log('\n' + bold('Model              NL Acc%   Sim Acc%   Score'));
  console.log('─────────────────────────────────────────────────');

  let bestModel = '';
  let bestScore = -1;

  const allModels = [...ENSEMBLE_MODELS, 'ensemble'];
  for (const m of allModels) {
    const s = scores[m];
    if (!s) continue;
    const nlPct  = s.nlTotal  > 0 ? ((s.nlCorrect  / s.nlTotal)  * 100).toFixed(1) : '0.0';
    const simPct = s.simTotal > 0 ? ((s.simCorrect / s.simTotal) * 100).toFixed(1) : '0.0';
    const score  = s.nlCorrect * 10 + s.simCorrect;

    const tag = m === 'ensemble' ? yellow(' [ENSEMBLE]') : '';
    console.log(`${m.padEnd(18)} ${nlPct.padStart(5)}%    ${simPct.padStart(5)}%     ${score}${tag}`);

    if (score > bestScore && m !== 'ensemble') {
      bestScore = score;
      bestModel = m;
    }
  }

  const ensS = scores['ensemble'];
  const bestS = scores[bestModel];

  console.log('\n' + bold('─────────────────────────────────────────────────'));
  console.log(bold(green(`  🏆  Best Single Model : ${bestModel}`)));
  if (ensS && bestS && ensS.simCorrect > bestS.simCorrect) {
    console.log(bold(yellow(`  📊  Ensemble beats best single model on simulation accuracy!`)));
    console.log(bold(yellow(`      Recommendation: keep ensemble ON for natural-language DFA/NFA`)));
  } else {
    console.log(bold(`  📊  Best single model matches/beats ensemble. You can set:`));
    console.log(bold(yellow(`      OLLAMA_MODEL=${bestModel}`)));
  }

  console.log('\n' + bold(cyan('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')));
  return bestModel;
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log(bold(cyan('\n╔═══════════════════════════════════════════════════════════╗')));
  console.log(bold(cyan('║   DFA / NFA Multi-Model Ensemble Test Suite               ║')));
  console.log(bold(cyan('║   Models: automata-qwen2 | automata-engine | automata-qwen ║')));
  console.log(bold(cyan('╚═══════════════════════════════════════════════════════════╝')));

  const { totalPass: rPass, totalTests: rTotal } = await phase1_regexTests();
  await phase2_perModelTests();
  await phase3_ensembleTests();
  const winner = phase4_scoringTable(rTotal);

  console.log(bold('\n✅ Test run complete.'));
  console.log(`Regex pipeline: ${rPass}/${rTotal} (${((rPass/rTotal)*100).toFixed(0)}%)\n`);
}

main().catch(e => { console.error(red('\n[FATAL] ' + e.message)); process.exit(1); });
