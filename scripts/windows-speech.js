// Input is fixed synthetic PCM from windows-speech.ps1. Only a parser is
// attached to the final transcript: this cannot send input to the desktop.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { WhisperServer } = require("../app/whisper");
const { usePackagedWhisper, transcribe } = require("../app/local-services");
const { Speech } = require("../app/speech");
const { fontCommand } = require("../app/controls/font");
const { spokenStop } = require("../app/languages");

async function main() {
  const clips = readFileSync(0, "utf8").trim().split(/\r?\n/);
  assert.equal(clips.length, 4);
  const server = new WhisperServer(process.argv[2]);
  assert(server.available());
  usePackagedWhisper(server);
  try {
    const endpoint = await server.start();
    assert.equal(new URL(endpoint).hostname, "127.0.0.1");
    const local = (url, options) => {
      assert.equal(url, endpoint + "/inference");
      return fetch(url, options);
    };
    const commands = [];
    for (const clip of clips) {
      const done = Promise.withResolvers();
      const signal = AbortSignal.timeout(60000);
      signal.addEventListener("abort", () => done.reject(signal.reason), {
        once: true,
      });
      const speech = new Speech(
        () => speech.reset(),
        (audio, pending) =>
          done.resolve(speech.transcript(audio, signal, pending)),
        undefined,
        16000,
      );
      speech.useLocalTranscription(
        (audio, signal) => transcribe(audio, local, signal, "en"),
        undefined,
        spokenStop,
      );
      const pcm = Buffer.concat([
        Buffer.from(clip, "base64"),
        Buffer.alloc(640 * 61),
      ]);
      const start = performance.now();
      for (let i = 0; i + 640 <= pcm.length; i += 640)
        speech.push(pcm.subarray(i, i + 640));
      const text = await done.promise;
      console.log(
        "Synthetic command:",
        text,
        Math.round(performance.now() - start),
        "ms",
      );
      commands.push(spokenStop(text) ? { mode: "stop" } : fontCommand(text));
      speech.reset();
    }
    assert.deepEqual(commands, [
      { mode: "guide" },
      { mode: "act", size: 14 },
      { mode: "act", size: 16 },
      { mode: "stop" },
    ]);
  } finally {
    usePackagedWhisper(null);
    server.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
