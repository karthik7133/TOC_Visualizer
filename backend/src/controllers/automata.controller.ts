import { Request, Response } from 'express';
import {
  GenerateRequest, SimulateRequest, SimulateResponse,
  AutomatonType, DFASchema, NFASchema, PDASchema, TMSchema,
  SimulationStep, TapeSnapshot, AutomatonSchema,
} from '../interfaces/schema.interface';
import { OllamaClient, EnsembleOllamaClient, extractAlphabetFromDescription, extractCFGFromAI } from '../config/ollama.config';
import { regexToNFA }    from '../core/dfa-nfa/thompson';
import { nfaToDFA }      from '../core/dfa-nfa/subset';
import { minimizeDFA }   from '../core/dfa-nfa/hopcroft';
import { cfgToPDA }      from '../core/pda/cfg-parser';
import { validateTM }    from '../core/tm/tm-validator';
import { enforceDeadState, dfaToNFA } from '../core/dfa-nfa/complete';

// ── Clients ────────────────────────────────────────────────────────────────
// EnsembleOllamaClient is used for DFA/NFA natural-language → regex extraction
// (queries all 3 fine-tuned automata models in parallel, majority vote wins).
// OllamaClient is used for everything else (PDA/TM full JSON generation).
const ensemble = new EnsembleOllamaClient();
const ollama   = new OllamaClient();   // kept for PDA / TM fallback paths

// ─── CFG Safety-Net ──────────────────────────────────────────────────────────
// Returns a CORRECT CFG string for languages the AI commonly misclassifies.
// The CFG is then fed into cfgToPDA() — no hardcoded PDAs here.

export function normaliseDesc(s: string): string {
  return s.toLowerCase()
    .replace(/[{}|≥≤≠∈]/g, m => ({'{':'','}':'','|':'','≥':'>=','≤':'<=','≠':'!=','∈':'in'}[m]??m))
    .replace(/\\ge\b/g,'>=').replace(/\\le\b/g,'<=').replace(/\\neq\b/g,'!=')
    .replace(/\\mid\b/g,'|').replace(/\s+/g,' ').trim();
}

function extractSymbols(d: string): [string, string] {
  // Find all matches of base^exponent where base is a lowercase letter or digit
  // and exponent is alphanumeric (like n, m, 2n, 3m, i, j)
  const matches = [...d.matchAll(/([a-z0-9])\s*\^\s*[a-z0-9+*-]+/gi)];
  if (matches.length >= 2) {
    const syms = matches.map(m => m[1]);
    const unique = [...new Set(syms)];
    if (unique.length >= 2) {
      return [unique[0], unique[1]];
    }
  }
  // Try to match set declarations like "over {0,1}", "over (a, b)"
  const setMatch = d.match(/over\s*\{?\s*([a-z0-9])\s*,\s*([a-z0-9])/i);
  if (setMatch) return [setMatch[1], setMatch[2]];
  
  // Try matching any occurrences of "0" and "1" or "a" and "b" in description
  if (d.includes('0') && d.includes('1')) return ['0', '1'];

  return ['a', 'b'];
}

function extractThreeSymbols(d: string): [string, string, string] {
  const matches = [...d.matchAll(/([a-z0-9])\s*\^\s*[a-z0-9+*-]+/gi)];
  const syms = matches.map(m => m[1]);
  const unique = [...new Set(syms)];
  
  if (unique.length >= 3) {
    return [unique[0], unique[1], unique[2]];
  }
  
  const candidates = ['a', 'b', 'c'];
  for (const char of d) {
    if (/[a-z0-9]/.test(char) && !candidates.includes(char)) {
      candidates.push(char);
    }
  }
  return [candidates[0] || 'a', candidates[1] || 'b', candidates[2] || 'c'];
}

/**
 * Maps common language descriptions to a provably-correct CFG string.
 * Returns null if the language is not in the known list.
 * The CFG string is then parsed by cfgToPDA() for grammar-simulation.
 */
export function deriveKnownCFG(desc: string): string | null {
  const d = normaliseDesc(desc);
  const [x, y] = extractSymbols(d);

  // Parse exponent bases to see how many unique alphabet letters are used in exponents
  const matches = [...d.matchAll(/([a-z0-9])\s*\^\s*[a-z0-9+*-]+/gi)];
  const bases = [...new Set(matches.map(m => m[1]))];

  // ── 3-Symbol Context-Free Languages ───────────────────────────────────────
  // Pattern A: Summation exponent, e.g. L = {a^n b^m c^(n+m)} or L = {a^(n+m) b^n c^m}
  const sumMatch = d.match(/\^(?:\(|{|)?([a-z])\s*\+\s*([a-z])(?:\)|}|)?/);
  if (sumMatch) {
    const [sx, sy, sz] = extractThreeSymbols(d);
    const sumPos = d.indexOf(sumMatch[0]);
    const firstExpPos = d.indexOf('^' + sumMatch[1]);
    const secondExpPos = d.indexOf('^' + sumMatch[2]);
    
    if (sumPos > firstExpPos && sumPos > secondExpPos) {
      if (/n,?\s*m\s*>=\s*0|>=?\s*0/.test(d)) {
        return `S -> ${sx}S${sz} | A\nA -> ${sy}A${sz} | e`;
      }
      return `S -> ${sx}S${sz} | A\nA -> ${sy}A${sz} | ${sy}${sz}`;
    } else if (sumPos < firstExpPos && sumPos < secondExpPos) {
      if (/n,?\s*m\s*>=\s*0|>=?\s*0/.test(d)) {
        return `S -> ${sx}S${sz} | A\nA -> ${sx}A${sy} | e`;
      }
      return `S -> ${sx}S${sz} | A\nA -> ${sx}A${sy} | ${sx}${sy}`;
    }
  }

  // Pattern B: Outer exponents equal, e.g. L = {a^n b^m c^n}
  const outerMatch = d.match(/\^([a-z])[\s\S]*\^([a-z])[\s\S]*\^\1/);
  if (outerMatch && outerMatch[1] !== outerMatch[2]) {
    const [ox, oy, oz] = extractThreeSymbols(d);
    if (/n,?\s*m\s*>=\s*0|>=?\s*0/.test(d)) {
      return `S -> ${ox}S${oz} | B\nB -> ${oy}B | e`;
    }
    return `S -> ${ox}S${oz} | ${ox}B${oz}\nB -> ${oy}B | ${oy}`;
  }

  // Pattern C: First two exponents equal, e.g. L = {a^n b^n c^m}
  const firstTwoMatch = d.match(/\^([a-z])[\s\S]*\^\1[\s\S]*\^([a-z])/);
  if (firstTwoMatch && firstTwoMatch[1] !== firstTwoMatch[2]) {
    const [fx, fy, fz] = extractThreeSymbols(d);
    const nGreaterEqual1 = /n\s*>=\s*1|i\s*>=\s*1/.test(d) || !/n\s*>=\s*0|i\s*>=\s*0/.test(d);
    const mGreaterEqual0 = /m\s*>=\s*0|j\s*>=\s*0/.test(d);
    
    const partA = nGreaterEqual1 ? `A -> ${fx}A${fy} | ${fx}${fy}` : `A -> ${fx}A${fy} | e`;
    const partC = mGreaterEqual0 ? `C -> ${fz}C | e` : `C -> ${fz}C | ${fz}`;
    return `S -> A C\n${partA}\n${partC}`;
  }

  // Pattern D: Last two exponents equal, e.g. L = {a^m b^n c^n}
  const lastTwoMatch = d.match(/\^([a-z])[\s\S]*\^([a-z])[\s\S]*\^\2/);
  if (lastTwoMatch && lastTwoMatch[1] !== lastTwoMatch[2]) {
    const [lx, ly, lz] = extractThreeSymbols(d);
    const mGreaterEqual0 = /m\s*>=\s*0|j\s*>=\s*0/.test(d);
    const nGreaterEqual1 = /n\s*>=\s*1|i\s*>=\s*1/.test(d) || !/n\s*>=\s*0|i\s*>=\s*0/.test(d);
    
    const partA = mGreaterEqual0 ? `A -> ${lx}A | e` : `A -> ${lx}A | ${lx}`;
    const partB = nGreaterEqual1 ? `B -> ${ly}B${lz} | ${ly}${lz}` : `B -> ${ly}B${lz} | e`;
    return `S -> A B\n${partA}\n${partB}`;
  }

  // ── 2-Symbol Context-Free Languages ───────────────────────────────────────
  // i != j  or  n != m  (NOT equal counts — union of more/fewer)
  if (/[ij]\s*!=\s*[ij]|[nm]\s*!=\s*[nm]|i\s*(?:!=|≠|not\s+equal)\s*j|n\s*(?:!=|≠|not\s+equal)\s*m/.test(d) ||
      /(?:i|n|count)\s+(?:!=|not\s+equal|differs?\s+from|is\s+not\s+equal)/i.test(d)) {
    return `S -> P | Q\nP -> ${x}P${y} | ${x}P | ${x}\nQ -> ${x}Q${y} | Q${y} | ${y}`;
  }

  // n > m  (strictly more x than y)
  if (/n\s*>\s*m|i\s*>\s*j/.test(d) && /\^n/.test(d) && /\^m/.test(d)) {
    return `S -> ${x}P${y} | ${x}\nP -> ${x}P${y} | ${x}P | ${x}`;
  }

  // n < m  (strictly fewer x than y)
  if (/n\s*<\s*m|i\s*<\s*j/.test(d) && /\^n/.test(d) && /\^m/.test(d)) {
    return `S -> ${x}Q${y} | ${y}\nQ -> ${x}Q${y} | Q${y} | ${y}`;
  }

  // n >= m (at least as many x as y)
  if (/n\s*>=\s*m|i\s*>=\s*j/.test(d) && /\^n/.test(d) && /\^m/.test(d)) {
    return `S -> ${x}S${y} | ${x}S | e`;
  }

  // n <= m (at most as many x as y)
  if (/n\s*<=\s*m|i\s*<=\s*j/.test(d) && /\^n/.test(d) && /\^m/.test(d)) {
    return `S -> ${x}S${y} | S${y} | e`;
  }

  // ── Palindromes ───────────────────────────────────────────────────────────
  if (/palindrome/.test(d)) {
    const alphaMatch = d.match(/\{?\s*([a-z0-9])\s*,\s*([a-z0-9])\s*\}?/);
    const [p, q] = alphaMatch ? [alphaMatch[1], alphaMatch[2]] : ['a', 'b'];
    // Centre-marked: xcx^R
    if (/centre.?marked|center.?marked|xcx/.test(d)) {
      return `S -> ${p}S${p} | ${q}S${q} | c`;
    }
    // Even-length only (ww^R style)
    if (/even.?length|ww\^?r/.test(d)) {
      return `S -> ${p}S${p} | ${q}S${q} | e`;
    }
    // General palindromes (odd + even)
    return `S -> ${p}S${p} | ${q}S${q} | ${p} | ${q} | e`;
  }

  // ww^R  (even-length palindromes described without the word 'palindrome')
  if (/ww\^?r|w\s*w\^r/.test(d)) {
    const alphaMatch = d.match(/\{?\s*([a-z0-9])\s*,\s*([a-z0-9])\s*\}?/);
    const [p, q] = alphaMatch ? [alphaMatch[1], alphaMatch[2]] : ['a', 'b'];
    return `S -> ${p}S${p} | ${q}S${q} | e`;
  }

  // ── Multiplier patterns (generic): a^n b^kn or a^kn b^n ──────────────────
  // Detect "^kn" where k >= 2  (covers 2n, 3n, 4n, ...)
  const multMatch = d.match(/\^(\d+)n/);
  const mult = multMatch ? parseInt(multMatch[1], 10) : 0;
  if (mult >= 2 && /\^n/.test(d)) {
    const posK = d.indexOf(`^${mult}n`);
    const posN = d.indexOf('^n');
    // x^n y^kn  (single exponent comes first)
    if (posN < posK) {
      return `S -> ${x}S${y.repeat(mult)} | ${x}${y.repeat(mult)}`;
    }
    // x^kn y^n  (multiplied exponent comes first)
    return `S -> ${x.repeat(mult)}S${y} | ${x.repeat(mult)}${y}`;
  }

  // m = kn  written explicitly (e.g. "m = 2n", "m equals 3n")
  const meqMatch = d.match(/m\s*=\s*(\d+)\s*n/);
  if (meqMatch) {
    const k = parseInt(meqMatch[1], 10);
    return `S -> ${x}S${y.repeat(k)} | ${x}${y.repeat(k)}`;
  }

  // ── Balanced brackets / parentheses ───────────────────────────────────────
  if (/square\s+bracket/.test(d) && /balanced|matching|nested/.test(d)) {
    return `S -> SS | [S] | e`;
  }
  if (/curly|brace/.test(d) && /balanced|matching|nested/.test(d)) {
    return `S -> SS | {S} | e`;
  }
  if (/dyck/.test(d)) {
    return `S -> SS | (S) | e`;
  }
  if (/balanced|matching|nested/.test(d) && /paren|bracket/.test(d)) {
    return `S -> SS | (S) | e`;
  }

  // ── Equal counts (interleaved, not just a^n b^n) ──────────────────────────
  if (/equal\s+(?:number|count)\s+of\s+[a-z0-9]'?s?\s+and\s+[a-z0-9]'?s?/.test(d) ||
      /same\s+(?:number|count)\s+of\s+[a-z0-9]'?s?\s+and\s+[a-z0-9]'?s?/.test(d)) {
    return `S -> ${x}S${y}S | ${y}S${x}S | e`;
  }

  // ── Simple base cases the AI sometimes confuses ───────────────────────────
  // Only apply simple 2-symbol base cases if there are exactly 2 unique bases in the description
  if (bases.length === 2) {
    // a^n b^n, n >= 0
    if (/\^n[\s\S]*\^n/.test(d) && /n\s*>=?\s*0/.test(d) && !/\d+n/.test(d)) {
      return `S -> ${x}S${y} | e`;
    }
    // a^n b^n, n >= 1
    if (/\^n[\s\S]*\^n/.test(d) && /n\s*>=?\s*1/.test(d) && !/\d+n/.test(d)) {
      return `S -> ${x}S${y} | ${x}${y}`;
    }
  }

  return null;   // Unknown — let the AI handle it
}

// ─── Generate ─────────────────────────────────────────────────────────────────

export async function generateAutomaton(req: Request, res: Response): Promise<void> {
  try {
    const { inputType, machineType, input }: GenerateRequest = req.body;
    let automaton: AutomatonSchema;

    switch (inputType) {
      case 'regex': {
        // Guard: reject natural-language input in regex mode
        const wordCount = input.trim().split(/\s+/).length;
        if (wordCount > 4) {
          res.status(400).json({ error: 'Regex mode only accepts regular expressions, not natural language. Switch to the "AI" input tab for natural language descriptions.' });
          return;
        }
        const nfaRaw = regexToNFA(input);
        // For both DFA and NFA: build minimal DFA first (Thompson → Subset → Minimize)
        // then convert to the target format.
        const minDFA = minimizeDFA(nfaToDFA(nfaRaw));
        if (machineType === AutomatonType.NFA) {
          const nfa: NFASchema = { ...dfaToNFA(minDFA), type: AutomatonType.NFA };
          automaton = nfa;
        } else {
          automaton = enforceDeadState(minDFA);
        }
        break;
      }
      case 'cfg': {
        automaton = cfgToPDA(input);
        break;
      }
      case 'pda-json': {
        const parsed = JSON.parse(input) as PDASchema;
        if (!parsed.states || !parsed.transitions || !parsed.startState) {
          res.status(400).json({ error: 'Invalid PDA JSON: must have states, startState, and transitions.' });
          return;
        }
        if (!parsed.type) parsed.type = AutomatonType.PDA;
        automaton = parsed;
        break;
      }
      case 'tm-json': {
        const parsed = JSON.parse(input) as TMSchema;
        const result = validateTM(parsed);
        if (!result.valid) {
          res.status(400).json({ error: 'TM validation failed', details: result.errors });
          return;
        }
        automaton = parsed;
        break;
      }
      case 'natural-language': {
        // ── Two-step pipeline for DFA / NFA ─────────────────────────────────
        // Step 1: ENSEMBLE — all 3 fine-tuned models queried in parallel;
        //         majority vote selects the best regex.
        // Step 2: Compile with Thompson → Subset Construction → Hopcroft
        //         Minimisation (provably correct, deterministic).
        if (machineType === AutomatonType.DFA || machineType === AutomatonType.NFA) {
          // ── Ensemble extraction ──────────────────────────────────────────
          const ensembleResult = await ensemble.ensembleExtractRegex(input);
          console.log(`[Ensemble Step-1] Result: ${JSON.stringify(ensembleResult ? { regex: ensembleResult.regex, winner: ensembleResult.winner } : null)} for: "${input}"`);

          if (ensembleResult) {
            const { alphabet: hintAlphabet, regex: rawRegex, winner } = ensembleResult;
            let regex = rawRegex;
            try {
              // Normalise epsilon spellings
              regex = regex.replace(/\bepsilon\b/gi, 'e').replace(/\bε\b/g, 'e');
              const nfaRaw = regexToNFA(regex);

              // Override alphabet with what the description says (e.g. "over {0,1}")
              if (hintAlphabet.length > 0) nfaRaw.alphabet = [...new Set([...nfaRaw.alphabet, ...hintAlphabet])].sort();

              // Build minimal DFA then convert to target format
              const minDFA = minimizeDFA(nfaToDFA(nfaRaw));

              if (machineType === AutomatonType.NFA) {
                automaton = { ...dfaToNFA(minDFA), type: AutomatonType.NFA } as NFASchema;
              } else {
                automaton = enforceDeadState(minDFA);
              }
              console.log(`[Ensemble Step-2] Compiled from regex "${regex}" (winner: ${winner}) → ${minDFA.states.length} states.`);
              break;
            } catch (regexErr) {
              console.warn(`[Ensemble Step-2] Regex compile failed (${(regexErr as Error).message}), falling back to full JSON.`);
            }
          }

          // Fallback: ask primary model for full JSON
          console.log('[Ensemble Fallback] All regex attempts failed — requesting full JSON from primary model.');
          const enrichedPrompt = `Request: ${input}\n\nIMPORTANT: You MUST include a "regex" key and ensure the alphabet matches what was specified in the request.`;
          const raw = await ollama.generate(enrichedPrompt);
          const parsed = JSON.parse(raw);
          const fallbackAlphabet: string[] = parsed.alphabet ?? extractAlphabetFromDescription(input);
          if (parsed.regex) {
            console.log(`[Ensemble Fallback] Compiling from JSON regex: "${parsed.regex}"`);
            const nfaRaw = regexToNFA(parsed.regex);
            if (fallbackAlphabet.length > 0) nfaRaw.alphabet = [...new Set([...nfaRaw.alphabet, ...fallbackAlphabet])].sort();
            const minDFA = minimizeDFA(nfaToDFA(nfaRaw));
            if (machineType === AutomatonType.NFA) {
              automaton = { ...dfaToNFA(minDFA), type: AutomatonType.NFA } as NFASchema;
            } else {
              automaton = enforceDeadState(minDFA);
            }
          } else {
            automaton = machineType === AutomatonType.DFA 
              ? enforceDeadState(parsed as DFASchema) 
              : (parsed as AutomatonSchema);
          }
          break;
        }

        // ── Universal PDA pipeline ─────────────────────────────────────────
        // Step 1: AI extracts CFG  →  Step 2: Grammar-simulation builds PDA
        // Works for ALL context-free languages. No hardcoding.
        if (machineType === AutomatonType.PDA) {
          // Safety-net: detect common languages the AI wrongly classifies as NOTCFL.
          // Returns a CORRECT CFG string (NOT a hardcoded PDA) — grammar-simulation handles the rest.
          const safetyNet = deriveKnownCFG(input);
          if (safetyNet) {
            console.log(`[Safety-net] Using known CFG for: "${input.slice(0, 60)}"`);
            automaton = cfgToPDA(safetyNet);
            break;
          }

          // Step 1: Ask AI for the CFG of this language
          let cfg: string | null = null;
          try {
            cfg = await extractCFGFromAI(ollama, input);
          } catch (notCFLErr) {
            // AI said NOTCFL — double-check: maybe it's wrong
            const notCFLMsg = (notCFLErr as Error).message;
            if (notCFLMsg.includes('not context-free')) {
              // Verify the description doesn't match a known CFL pattern
              // (AI sometimes wrongly calls i!=j "not context-free")
              throw new Error(
                `The AI determined this language is not context-free. ` +
                `Note: languages like {a^i b^j | i≠j} ARE context-free. ` +
                `Try rephrasing your description more precisely.`
              );
            }
            throw notCFLErr;
          }
          console.log(`[AI PDA] Extracted CFG:\n${cfg}`);

          if (cfg) {
            try {
              automaton = cfgToPDA(cfg);
              console.log('[AI PDA] Built grammar-simulation PDA from CFG successfully.');
              break;
            } catch (cfgErr) {
              const cfgMsg = (cfgErr as Error).message;
              if (cfgMsg.includes('not context-free')) throw cfgErr;
              console.warn(`[AI PDA] cfgToPDA failed (${cfgMsg}), trying full JSON fallback...`);
            }
          }

          // Fallback: ask model for full PDA JSON (only if CFG path completely failed)
          console.log('[AI PDA] Attempting full PDA JSON generation as last resort...');
          const pdaPrompt = `Generate a valid PDA JSON for: ${input}\nMachine type: PDA.`;
          const raw = await ollama.generate(pdaPrompt);
          let parsedPDA: AutomatonSchema;
          try {
            parsedPDA = JSON.parse(raw) as AutomatonSchema;
          } catch {
            throw new Error(
              'The AI could not generate a valid PDA for this description. ' +
              'Try rephrasing, e.g. "PDA for L = {a^n b^n | n >= 1}".'
            );
          }
          if (!parsedPDA || !(parsedPDA as PDASchema).states) {
            throw new Error('AI returned an incomplete PDA. Try rephrasing your description.');
          }
          automaton = parsedPDA;
          break;
        }


        // ── TM: full JSON from model ──────────────────────────────────────
        const enrichedPrompt = `Request: ${input}\n\nMachine type: ${machineType}`;
        const raw = await ollama.generate(enrichedPrompt);
        automaton = JSON.parse(raw) as AutomatonSchema;
        break;
      }
      default:
        res.status(400).json({ error: `Unknown inputType: ${(req.body as GenerateRequest).inputType}` });
        return;
    }

    res.json({ automaton });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
}

// ─── Simulate — DFA ───────────────────────────────────────────────────────────

function simulateDFA(dfa: DFASchema, input: string): SimulateResponse {
  const steps: SimulationStep[] = [];
  let state = dfa.startState;

  steps.push({ stepIndex: 0, state, symbol: null, edgeId: null, memorySnapshot: null, accepted: false, rejected: false });

  for (let i = 0; i < input.length; i++) {
    const sym    = input[i];
    const next   = dfa.transitions[state]?.[sym];
    const edgeId = next ? `${state}-${sym}-${next}` : null;

    if (!next) {
      steps.push({ stepIndex: i + 1, state, symbol: sym, edgeId: null, memorySnapshot: null, accepted: false, rejected: true });
      return { steps, accepted: false };
    }
    state = next;
    steps.push({ stepIndex: i + 1, state, symbol: sym, edgeId, memorySnapshot: null, accepted: false, rejected: false });
  }

  const accepted = dfa.acceptStates.includes(state);
  steps[steps.length - 1].accepted = accepted;
  steps[steps.length - 1].rejected = !accepted;
  return { steps, accepted };
}

// ─── Simulate — NFA (BFS over state sets) ────────────────────────────────────

function epsilonClosure(states: Set<string>, trans: NFASchema['transitions']): Set<string> {
  const cl = new Set(states); const q = [...states];
  while (q.length) { const s = q.pop()!; for (const t of trans[s]?.[''] ?? []) if (!cl.has(t)) { cl.add(t); q.push(t); } }
  return cl;
}

function simulateNFA(nfa: NFASchema, input: string): SimulateResponse {
  const steps: SimulationStep[] = [];
  let current = epsilonClosure(new Set([nfa.startState]), nfa.transitions);
  steps.push({ stepIndex: 0, state: [...current].join(','), symbol: null, edgeId: null, memorySnapshot: null, accepted: false, rejected: false });

  for (let i = 0; i < input.length; i++) {
    const sym  = input[i];
    const next = new Set<string>();

    // Track which edges are being crossed (source → target pairs for this symbol)
    const crossedEdges: string[] = [];
    for (const s of current) {
      for (const t of nfa.transitions[s]?.[sym] ?? []) {
        next.add(t);
        // Edge ID format must match what GraphCanvas builds: `${src}-${sym}-${tgt}`
        crossedEdges.push(`${s}-${sym}-${t}`);
      }
    }

    const closure = epsilonClosure(next, nfa.transitions);
    if (closure.size === 0) {
      steps.push({ stepIndex: i + 1, state: '∅', symbol: sym, edgeId: null, memorySnapshot: null, accepted: false, rejected: true });
      return { steps, accepted: false };
    }
    current = closure;
    const stateLabel = [...current].join(',');
    // Use the first crossed edge as the active edge for animation
    const edgeId = crossedEdges.length > 0 ? crossedEdges[0] : null;
    steps.push({ stepIndex: i + 1, state: stateLabel, symbol: sym, edgeId, memorySnapshot: null, accepted: false, rejected: false });
  }

  const accepted = [...current].some(s => nfa.acceptStates.includes(s));
  steps[steps.length - 1].accepted = accepted;
  steps[steps.length - 1].rejected = !accepted;
  return { steps, accepted };
}


// ─── Simulate — PDA (BFS with deduplication for grammar-simulation PDAs) ─────

function simulatePDA(pda: PDASchema, input: string): SimulateResponse {
  type PDAConfig = { state: string; inputIdx: number; stack: string[]; history: SimulationStep[] };

  const initial: PDAConfig = {
    state: pda.startState, inputIdx: 0,
    stack: [pda.startStackSymbol],
    history: [{ stepIndex: 0, state: pda.startState, symbol: null, edgeId: null, memorySnapshot: [pda.startStackSymbol], accepted: false, rejected: false }],
  };

  const queue: PDAConfig[] = [initial];

  // Deduplication: skip (state, inputIdx, stack) triples we've already explored.
  // Grammar-simulation PDAs are massively nondeterministic — without this, BFS
  // explodes exponentially and hits the limit before finding the accepting path,
  // producing false "Rejected" results.
  // Key = state + inputIdx + top-10 stack items (enough to distinguish paths).
  const seen = new Set<string>();

  const LIMIT = 100_000;   // high cap — dedup makes this rarely reached
  let visited = 0;
  let longestRejectPath: SimulationStep[] = initial.history;

  while (queue.length && visited++ < LIMIT) {
    const cfg = queue.shift()!;
    const { state, inputIdx, stack, history } = cfg;

    // Deduplication key: state + inputIdx + top 10 stack symbols
    const stackKey = stack.slice(-10).join(',');
    const dedupKey = `${state}|${inputIdx}|${stackKey}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    // Track longest explored path for rejection reporting
    if (history.length > longestRejectPath.length) longestRejectPath = history;

    // Check accept: consumed all input AND in accept state
    if (pda.acceptStates.includes(state) && inputIdx === input.length) {
      const steps = [...history];
      steps[steps.length - 1].accepted = true;
      return { steps, accepted: true };
    }

    if (stack.length === 0) continue; // stack empty, can't continue
    const topOfStack = stack[stack.length - 1];

    const tryTransitions = (symbol: string) => {
      // Normalize: look up both 'ε' and '' as epsilon key
      const epsilonKeys = symbol === 'ε' ? ['ε', ''] : [symbol];
      for (const key of epsilonKeys) {
        const entries = pda.transitions[state]?.[key] ?? [];
        for (const entry of entries) {
          // topOfStack must match exactly
          if (entry.topOfStack !== topOfStack) continue;
          const newStack = [...stack.slice(0, -1), ...[...entry.pushSymbols].reverse()];
          const newIdx   = symbol === 'ε' ? inputIdx : inputIdx + 1;
          const sym      = symbol === 'ε' ? null : symbol;
          const step: SimulationStep = {
            stepIndex:      history.length,
            state:          entry.targetState,
            symbol:         sym,
            edgeId:         `${state}-${symbol === 'ε' ? 'ε' : symbol}-${entry.targetState}`,
            memorySnapshot: [...newStack].reverse(), // display top at index 0
            accepted: false, rejected: false,
          };
          queue.push({ state: entry.targetState, inputIdx: newIdx, stack: newStack, history: [...history, step] });
        }
      }
    };

    // Try ε-transitions first, then input symbol
    tryTransitions('ε');
    if (inputIdx < input.length) tryTransitions(input[inputIdx]);
  }

  // No accepting path found — return the longest path with final step marked rejected
  const steps = [...longestRejectPath];
  steps[steps.length - 1] = { ...steps[steps.length - 1], rejected: true };
  return { steps, accepted: false };
}



// ─── Simulate — TM ───────────────────────────────────────────────────────────

function simulateTM(tm: TMSchema, input: string): SimulateResponse {
  const steps: SimulationStep[] = [];
  const tape    = input.split('');
  if (tape.length === 0) tape.push(tm.blankSymbol);
  let   head    = 0;
  let   state   = tm.startState;
  const LIMIT   = 1000;

  const snap = (): TapeSnapshot => ({ tape: [...tape], headPosition: head });

  steps.push({ stepIndex: 0, state, symbol: null, edgeId: null, memorySnapshot: snap(), accepted: false, rejected: false });

  for (let tick = 0; tick < LIMIT; tick++) {
    if (state === tm.acceptState) { steps[steps.length - 1].accepted = true; return { steps, accepted: true }; }
    if (state === tm.rejectState) { steps[steps.length - 1].rejected = true; return { steps, accepted: false }; }

    while (tape.length <= head) tape.push(tm.blankSymbol);
    const read = tape[head] ?? tm.blankSymbol;
    const tr   = tm.transitions[state]?.[read];

    if (!tr) { steps[steps.length - 1].rejected = true; return { steps, accepted: false }; }

    tape[head] = tr.writeSymbol;
    const edgeId = `${state}-${read}-${tr.targetState}`;
    if (tr.direction === 'L') head = Math.max(0, head - 1);
    else if (tr.direction === 'R') head++;
    state = tr.targetState;

    steps.push({ stepIndex: tick + 1, state, symbol: read, edgeId, memorySnapshot: snap(), accepted: false, rejected: false });
  }

  steps[steps.length - 1].rejected = true;
  return { steps, accepted: false };
}

// ─── Public Controller ────────────────────────────────────────────────────────

export async function simulateAutomaton(req: Request, res: Response): Promise<void> {
  try {
    const { automaton, inputString }: SimulateRequest = req.body;
    let result: SimulateResponse;

    switch (automaton.type) {
      case AutomatonType.DFA: result = simulateDFA(automaton as DFASchema, inputString); break;
      case AutomatonType.NFA: result = simulateNFA(automaton as NFASchema, inputString); break;
      case AutomatonType.PDA: result = simulatePDA(automaton as PDASchema, inputString); break;
      case AutomatonType.TM:  result = simulateTM (automaton as TMSchema,  inputString); break;
      default:
        res.status(400).json({ error: 'Unknown automaton type' });
        return;
    }

    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: msg });
  }
}
