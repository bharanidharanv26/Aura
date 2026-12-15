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

// Windows variable names are case-insensitive, so compare them that way.
const isCredential = (name) => credentials.includes(name.toUpperCase());

function withoutCredentials(env = process.env) {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !isCredential(name)),
  );
}

module.exports = { credentials, isCredential, withoutCredentials };
