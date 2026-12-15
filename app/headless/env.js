// Every provider key Opensky reads. Only the model client needs one, so screen
// helpers and launched apps start without them.
const credentials = [
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "OPENROUTER_API_KEY",
  "GEMINI_API_KEY",
  "AI_GATEWAY_API_KEY",
  "OPENSKY_CUSTOM_API_KEY",
  "DEEPSEEK_API_KEY",
];

function withoutCredentials(env = process.env) {
  const copy = { ...env };
  for (const name of credentials) delete copy[name];
  return copy;
}

module.exports = { credentials, withoutCredentials };
