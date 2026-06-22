export interface ImageAutomatonJSON {
  states: string[];
  alphabet: string[];
  transitions: {
    from: string;
    to: string;
    label: string;
  }[];
  start_state: string;
  final_states: string[];
}

// ─── JSON Extraction ──────────────────────────────────────────────────────────

/**
 * Try strict JSON.parse first (works when format:'json' is honoured).
 * Falls back to resilient regex extraction for any partial/malformed output.
 */
function extractJSON(text: string): ImageAutomatonJSON {
  // 1. Strip <think>...</think> blocks (qwen3-vl thinking mode)
  const noThink = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // 2. Strip markdown code fences if present
  const stripped = noThink.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();

  // 2. Try strict parse on the whole response first
  try {
    const parsed = JSON.parse(stripped);
    if (parsed && Array.isArray(parsed.states)) return parsed as ImageAutomatonJSON;
  } catch (_) { /* fall through */ }

  // 3. Extract the outermost JSON object
  const start = stripped.indexOf('{');
  const end   = stripped.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    try {
      const parsed = JSON.parse(stripped.slice(start, end + 1));
      if (parsed && Array.isArray(parsed.states)) return parsed as ImageAutomatonJSON;
    } catch (_) { /* fall through */ }
  }

  // 4. Last resort: field-by-field regex (order-agnostic)
  return resilientParse(text);
}

/**
 * Order-agnostic field-level regex fallback.
 * Handles any key ordering in the model output.
 */
function resilientParse(text: string): ImageAutomatonJSON {
  const extractArray = (key: string): string[] => {
    const regex = new RegExp(`"${key}"\\s*:\\s*\\[([^\\]]*)\\]`);
    const match = text.match(regex);
    if (!match) return [];
    return match[1].split(',').map(s => s.replace(/"/g, '').trim()).filter(Boolean);
  };

  const extractString = (key: string): string => {
    const regex = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`);
    const match = text.match(regex);
    return match ? match[1] : '';
  };

  const states      = extractArray('states');
  const alphabet    = extractArray('alphabet');
  const start_state = extractString('start_state');
  const final_states = extractArray('final_states');

  // Order-agnostic: extract each field independently within each {...} block
  const transitions: { from: string; to: string; label: string }[] = [];
  const objectRegex = /\{([^}]+)\}/g;
  let objMatch: RegExpExecArray | null;

  while ((objMatch = objectRegex.exec(text)) !== null) {
    const block = objMatch[1];
    const from  = (block.match(/"from"\s*:\s*"([^"]+)"/))?.[1];
    const to    = (block.match(/"to"\s*:\s*"([^"]+)"/))?.[1];
    const label = (block.match(/"label"\s*:\s*"([^"]+)"/))?.[1];
    if (from && to && label !== undefined) {
      transitions.push({ from, to, label: label ?? '' });
    }
  }

  return { states, alphabet, transitions, start_state, final_states };
}

// ─── Vision Service ───────────────────────────────────────────────────────────

/**
 * Parse qwen3-vl:2b plain-English output into ImageAutomatonJSON.
 *
 * Expected output format (no JSON braces — those trigger infinite thinking):
 *   STATES: q1, q2, q3
 *   START: q1
 *   FINALS: q1
 *   ALPHABET: a, b, eps
 *   TRANSITIONS:
 *   q1-b->q2
 *   q2-a->q2
 *   q2-a->q3
 *   q3-a->q1
 *   q1-eps->q3
 */
function parseNaturalLanguageOutput(text: string): ImageAutomatonJSON {
  // ── Step 1: Extract all transitions first (most reliable signal) ──────────
  // Pattern: FROM-LABEL->TO  (e.g. q0-eps->q1, q1-a->q2)
  const transitions: { from: string; to: string; label: string }[] = [];
  const p1 = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*-([^->\s,]{1,8})->\s*([a-zA-Z_][a-zA-Z0-9_]*)\b/g;
  let m: RegExpExecArray | null;
  while ((m = p1.exec(text)) !== null) {
    transitions.push({ from: m[1], to: m[3], label: m[2] });
  }
  // Arrow style: FROM --label--> TO
  if (transitions.length === 0) {
    const p2 = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s+--([^-\s]+)-->\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/g;
    while ((m = p2.exec(text)) !== null) {
      transitions.push({ from: m[1], to: m[3], label: m[2].trim() });
    }
  }
  // "qX transitions on X to qY" style (prose thinking output)
  const p3 = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s+(?:transitions?|goes?|moves?)\s+on\s+(\S+)\s+to\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/gi;
  while ((m = p3.exec(text)) !== null) {
    const lbl = m[2].replace(/[,;.]/g, '');
    if (!transitions.find(t => t.from === m![1] && t.to === m![3] && t.label === lbl))
      transitions.push({ from: m[1], to: m[3], label: lbl });
  }

  // ── Step 2: Derive state set from transitions ─────────────────────────────
  const stateSet = new Set<string>();
  for (const t of transitions) { stateSet.add(t.from); stateSet.add(t.to); }

  // ── Step 3: Try to find structured fields, validate against known states ──
  const isState = (s: string) => stateSet.size === 0 || stateSet.has(s);

  const extractField = (key: string): string => {
    // Match "STATES:", "So STATES:", "Now START:" etc. — allow prose before keyword
    const regex = new RegExp(`(?:^|\\s)${key}\\s*:?\\s*([^\\n]{1,120})`, 'im');
    const match = text.match(regex);
    return match ? match[1].trim() : '';
  };
  const extractList = (key: string): string[] =>
    extractField(key).split(/[,;]+/).map(s => s.trim()).filter(s => s.length > 0 && s.length < 20);

  // States: prefer structured field, fall back to transition-derived
  let states = extractList('STATES').filter(isState);
  if (states.length === 0) states = [...stateSet];

  // Alphabet: look for structured field OR gather unique labels
  let alphabet = extractList('ALPHABET').filter(s => s.length <= 5);
  if (alphabet.length === 0) {
    alphabet = [...new Set(transitions.map(t => t.label))];
  }

  // Start state: first match of a known state name
  let start_state = '';
  const startLine = extractField('START');
  const startCandidate = startLine.split(/[\s,]/)[0] ?? '';
  if (isState(startCandidate)) start_state = startCandidate;
  // Heuristic: look for "start state is qX" or "qX is the start"
  if (!start_state) {
    const sm = text.match(/(?:start state is|initial state is|start(?:ing)? state[:\s]+)\s*([a-zA-Z_][a-zA-Z0-9_]*)/i);
    if (sm && isState(sm[1])) start_state = sm[1];
  }
  // Fallback: first state mentioned
  if (!start_state && states.length > 0) start_state = states[0];

  // Final states: validate each candidate against known states
  let final_states: string[] = [];
  const finalsLine = extractList('FINALS');
  final_states = finalsLine.filter(isState);
  if (final_states.length === 0) {
    // Heuristic: "qX is a final/accept state" or "double circle"
    const fm = [...text.matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)\s+(?:is\s+(?:a\s+)?(?:final|accept|accepting)|has\s+a?\s+double\s+circle)/gi)];
    for (const match of fm) { if (isState(match[1])) final_states.push(match[1]); }
  }

  return { states, alphabet, transitions, start_state, final_states };
}

export async function extractAutomatonFromImage(base64Image: string): Promise<ImageAutomatonJSON> {
  // Strip data URL prefix if present
  const cleanBase64 = base64Image.replace(/^data:image\/\w+;base64,/, '');
  console.log(`[Vision] Image base64 length: ${cleanBase64.length}`);

  // CRITICAL: Do NOT include any { } JSON syntax in this prompt.
  // qwen3-vl:2b enters an infinite thinking loop (3000+ think tokens, 0 output)
  // whenever the prompt contains JSON examples. Use plain-English instructions only.
  const prompt = `You are an expert at reading finite automaton diagrams.

Carefully analyze this diagram and answer in EXACTLY this format (no JSON, no braces):
STATES: list every state name separated by commas
START: the single start state (has an incoming arrow from nowhere)
FINALS: list every accept/final state (drawn with double circles) separated by commas
ALPHABET: list every input symbol separated by commas, use eps for epsilon
TRANSITIONS:
FROM-LABEL->TO
(one per line, include self-loops, if arrow has labels a,b write two lines)

Example output:
STATES: q1, q2, q3
START: q1
FINALS: q1
ALPHABET: a, b, eps
TRANSITIONS:
q1-b->q2
q2-a->q2
q2-a->q3
q2-b->q3
q3-a->q1
q1-eps->q3

Now analyze the diagram:`;

  console.log(`[Vision] Calling Ollama with qwen3-vl:2b (think:false, JSON-free prompt)...`);

  const res = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen3-vl:2b',
      stream: false,
      // Root cause of empty responses: qwen3-vl:2b hits the default num_predict=2048
      // entirely on <think> tokens (done_reason:length), leaving 0 tokens for content.
      // Fix: raise num_predict so it can finish thinking AND write the answer.
      // num_ctx must also be large enough to hold the full image + prompt tokens.
      options: {
        num_predict: 4096,
        num_ctx: 8192,
      },
      messages: [
        {
          role: 'user',
          content: prompt,
          images: [cleanBase64],
        }
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Ollama API error ${res.status}: ${errText}`);
  }

  const data = await res.json() as {
    message: { content: string; thinking?: string };
    eval_count?: number;
    prompt_eval_count?: number;
    done_reason?: string;
  };

  // qwen3-vl:2b in thinking mode puts its chain-of-thought in message.thinking
  // and leaves message.content empty when num_predict is exhausted by thinking tokens.
  // We try content first (ideal), then fall back to the thinking text which contains
  // the actual answer embedded in the analysis.
  const contentRaw = data.message?.content ?? '';
  const thinkRaw   = (data.message as any)?.thinking ?? '';
  const rawContent = contentRaw.trim() !== '' ? contentRaw : thinkRaw;

  console.log(`[Vision] eval_count=${data.eval_count} done_reason=${data.done_reason} content_len=${contentRaw.length} think_len=${thinkRaw.length}`);
  console.log(`[Vision] Using: ${contentRaw.trim() !== '' ? 'content' : 'thinking'} field`);
  console.log(`[Vision] Raw (first 800):\n${rawContent.slice(0, 800)}`);

  if (!rawContent || rawContent.trim() === '') {
    throw new Error(`qwen3-vl:2b returned empty (eval_count=${data.eval_count}, done_reason=${data.done_reason}).`);
  }

  // Try JSON first (in case model still outputs JSON), then NL parser
  let parsed: ImageAutomatonJSON;
  try {
    parsed = extractJSON(rawContent);
    if (!parsed.states || parsed.states.length === 0) throw new Error('no states in JSON');
  } catch {
    parsed = parseNaturalLanguageOutput(rawContent);
  }

  // Validate minimum viable result
  if (!parsed.states || parsed.states.length === 0) {
    console.error('[Vision] Parsed result has no states. Raw:\n', rawContent.slice(0, 400));
    throw new Error('Could not extract automaton states from the image. Try a cleaner diagram.');
  }

  console.log(`[Vision] Parsed: ${parsed.states.length} states, ${parsed.transitions.length} transitions, start="${parsed.start_state}", finals=[${parsed.final_states}]`);
  return parsed;
}
