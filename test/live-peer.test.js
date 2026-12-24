const test = require("node:test");
const assert = require("node:assert/strict");
const LivePeer = require("../app/live-peer");

function pair(exchange = async () => "answer") {
  const tracks = [];
  const source = (kind) => ({
    kind,
    readyState: "live",
    clone() {
      const track = {
        kind,
        enabled: true,
        readyState: "live",
        stop() {
          this.readyState = "ended";
        },
      };
      tracks.push(track);
      return track;
    },
  });
  const attached = [];
  const events = { readyState: "open", send() {} };
  const transceivers = [];
  const connection = {
    iceGatheringState: "complete",
    addTransceiver(kind, { direction }) {
      const item = {
        kind,
        currentDirection: direction,
        setCodecPreferences(list) {
          this.codecs = list;
        },
        sender: {
          async replaceTrack(track) {
            attached.push(track);
          },
        },
      };
      transceivers.push(item);
      return item;
    },
    createDataChannel(label) {
      assert.equal(label, "oai-events");
      return events;
    },
    async createOffer() {
      assert.equal(transceivers[1].currentDirection, "sendonly");
      assert.deepEqual(transceivers[1].codecs, [{ mimeType: "video/H264" }]);
      return { sdp: "offer" };
    },
    async setLocalDescription(offer) {
      this.localDescription = offer;
    },
    async setRemoteDescription(answer) {
      assert.deepEqual(answer, { type: "answer", sdp: "answer" });
      this.answered = true;
    },
    close() {
      this.closed = true;
    },
  };
  const speaker = { pause() {} };
  const errors = [];
  const peer = new LivePeer({
    id: "one",
    connection,
    speaker,
    exchange,
    codecs: [{ mimeType: "video/VP8" }, { mimeType: "video/H264" }],
    failed: () => errors.push("failed"),
  });
  const start = () => peer.start(source("audio"), source("video"));
  const event = (type) => events.onmessage({ data: JSON.stringify({ type }) });
  return { peer, start, event, tracks, attached, connection, speaker, errors };
}

test("media starts once, after session.started, and pauses for review", async () => {
  const { peer, start, event, tracks, attached, connection, speaker } = pair();
  await start();
  assert.equal(connection.answered, true);
  await event("response.function_call_arguments.done");
  assert.equal(attached.length, 0);
  await event("session.started");
  await event("session.started");
  assert.deepEqual(
    attached.map((t) => t.kind),
    ["audio", "video"],
  );
  assert.ok(tracks.every((t) => t.enabled));
  assert.equal(peer.pause("one"), true);
  assert.ok(tracks.every((t) => !t.enabled));
  assert.equal(speaker.muted, true);
  peer.resume("older");
  assert.ok(tracks.every((t) => !t.enabled));
  peer.resume("one");
  assert.ok(tracks.every((t) => t.enabled));
  peer.close();
  peer.resume("one");
  assert.ok(tracks.every((t) => t.readyState === "ended" && !t.enabled));
  assert.equal(connection.closed, true);
});

test("a late exchange cannot reopen an ended voice session", async () => {
  const reply = Promise.withResolvers();
  const sent = Promise.withResolvers();
  const { peer, start, connection, errors } = pair(() => {
    sent.resolve();
    return reply.promise;
  });
  const call = start();
  await sent.promise;
  peer.close();
  reply.resolve("answer");
  await call;
  assert.equal(connection.answered, undefined);
  assert.deepEqual(errors, []);
});

test("a peer disconnect ends sharing once", async () => {
  const { peer, start, event, connection, errors, tracks } = pair();
  await start();
  await event("session.started");
  connection.connectionState = "disconnected";
  connection.onconnectionstatechange();
  await event("session.closed");
  assert.equal(peer.ready, false);
  assert.ok(tracks.every((t) => t.readyState === "ended"));
  assert.deepEqual(errors, ["failed"]);
});

test("startup timeout, missing H.264 and rejected offers fail closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const problem of ["timeout", "codec", "offer", "direction"]) {
    const { peer, event, start, errors, connection, tracks } = pair(async () =>
      problem === "offer" ? null : "answer",
    );
    if (problem === "codec") peer.codecs = [];
    if (problem === "direction") {
      const make = connection.addTransceiver;
      connection.addTransceiver = (kind, options) => ({
        ...make(kind, options),
        currentDirection: "inactive",
      });
    }
    await start();
    if (problem === "timeout") t.mock.timers.tick(30000);
    if (problem === "direction") await event("session.started");
    assert.equal(connection.closed, true, problem);
    assert.ok(tracks.every((t) => t.readyState === "ended"));
    assert.deepEqual(errors, ["failed"]);
  }
});
