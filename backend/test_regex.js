const raw = '{"states":["q0","q1","q2"], "alphabet":["0","ε","1"], "transitions":[{"from":"q0","to":"q0","label":"0"}, {"from":"q0","to":"q1","label":"ε"}, {"from":"q0","to":"q2","label":"1"}, {"from":"q1","to":"q2","label":"1"}, {"from":"q2","to":"q2","label":"1"]}, "start_state":"q0", "final_states":["q1","q2"]}';

function resilientParse(text) {
  const extractArray = (key) => {
    const regex = new RegExp(`"${key}"\\s*:\\s*\\[([^\\]]*)\\]`);
    const match = text.match(regex);
    if (!match) return [];
    return match[1].split(',').map(s => s.replace(/"/g, '').trim()).filter(Boolean);
  };

  const extractString = (key) => {
    const regex = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`);
    const match = text.match(regex);
    return match ? match[1] : '';
  };

  const states = extractArray('states');
  const alphabet = extractArray('alphabet');
  const start_state = extractString('start_state');
  const final_states = extractArray('final_states');

  const transitions = [];
  const transRegex = /"from"\s*:\s*"([^"]+)"\s*,\s*"to"\s*:\s*"([^"]+)"\s*,\s*"label"\s*:\s*"([^"]+)"/g;
  let match;
  while ((match = transRegex.exec(text)) !== null) {
    transitions.push({ from: match[1], to: match[2], label: match[3] });
  }

  return { states, alphabet, transitions, start_state, final_states };
}

console.log(resilientParse(raw));
