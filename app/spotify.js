const { withoutCommandPrefix } = require("./commands");

// Only the person's request names a song. Never take a title from tool
// arguments, window text, a playlist or the first result in a search.
function spotifyCommand(input) {
  if (typeof input !== "string") return;
  const text = withoutCommandPrefix(input.trim())
    .replace(/[.!?。！？]+$/u, "")
    .replace(/,? please$/i, "");
  const match =
    /^(?:(?:go(?: to)?|open|launch) (?:the )?spotify(?: app)?(?:,? (?:and |then )?|\. )|spotify,? )play (.+)$/i.exec(
      text,
    ) ?? /^play (.+) (?:on|in) spotify$/i.exec(text);
  if (!match) return;
  const title = match[1]
    .replace(/^(?:the )?song /i, "")
    .replace(/ song$/i, "")
    .replace(/^["“](.+)["”]$/, "$1")
    .trim();
  if (
    title.length > 80 ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’().,-]*$/u.test(title) ||
    /\b(?:and then|then|and (?:play|open|send|click|type|delete|share|go|run))\b/i.test(
      title,
    ) ||
    /[\p{Cc}\p{Cf}]/u.test(input)
  )
    return { invalid: true };
  return { title };
}

module.exports = { spotifyCommand };
