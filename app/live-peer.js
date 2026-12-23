// Renderer only. No credentials, model tools, desktop IPC or new capture.
// The original tracks stay local for Whisper and bound screenshots.
class LivePeer {
  constructor({
    id,
    exchange,
    failed,
    connection = new RTCPeerConnection(),
    speaker = new Audio(),
    codecs = RTCRtpSender.getCapabilities("video")?.codecs || [],
  }) {
    Object.assign(this, { id, exchange, failed, connection, speaker, codecs });
    this.tracks = [];
    this.ready = false;
    speaker.muted = true;
  }

  async start(mic, screen) {
    const { connection, speaker } = this;
    if (this.closed || this.events) return;
    this.timer = setTimeout(() => this.fail(), 30000);
    try {
      const codecs = this.codecs.filter(
        (codec) => codec.mimeType.toLowerCase() === "video/h264",
      );
      if (!codecs.length) return this.fail();
      for (const source of [mic, screen]) {
        if (source.readyState !== "live") return this.fail();
        const track = source.clone();
        track.enabled = false;
        track.onended = () => this.fail();
        this.tracks.push(track);
      }
      const audio = connection.addTransceiver("audio", {
        direction: "sendrecv",
      });
      const video = connection.addTransceiver("video", {
        direction: "sendonly",
      });
      video.setCodecPreferences(codecs);
      connection.onconnectionstatechange = () => {
        const state = connection.connectionState;
        if (["disconnected", "failed", "closed"].includes(state))
          this.fail();
      };
      connection.ontrack = ({ track }) => {
        if (this.closed || track.kind !== "audio") return;
        track.onended = () => this.fail();
        speaker.srcObject = new MediaStream([track]);
        speaker.play().catch(() => this.fail());
      };
      const events = (this.events = connection.createDataChannel("oai-events"));
      events.onclose = events.onerror = () => this.fail();
      events.onmessage = async ({ data }) => {
        if (this.closed) return;
        try {
          const { type } = JSON.parse(data);
          if (type === "session.closed" || type === "error") return this.fail();
          if (type !== "session.started" || this.started) return;
          this.started = true;
          if (
            video.currentDirection !== "sendonly" ||
            audio.currentDirection !== "sendrecv"
          )
            return this.fail();
          await Promise.all([
            audio.sender.replaceTrack(this.tracks[0]),
            video.sender.replaceTrack(this.tracks[1]),
          ]);
          if (this.closed) return;
          clearTimeout(this.timer);
          this.ready = true;
          this.resume(this.id);
        } catch {
          this.fail();
        }
      };
      const offer = await connection.createOffer();
      if (this.closed) return;
      await connection.setLocalDescription(offer);
      if (this.closed) return;
      // One SDP exchange, with all candidates. No trickle or reconnect.
      if (connection.iceGatheringState !== "complete")
        await new Promise((resolve) => {
          this.cancelIce = resolve;
          connection.onicegatheringstatechange = () => {
            if (connection.iceGatheringState === "complete") resolve();
          };
        });
      if (this.closed) return;
      const sdp = await this.exchange(connection.localDescription.sdp);
      if (this.closed) return;
      if (!sdp) return this.fail();
      await connection.setRemoteDescription({ type: "answer", sdp });
    } catch {
      this.fail();
    }
  }

  pause(id) {
    if (id !== this.id || !this.ready) return false;
    this.speaker.muted = true;
    for (const track of this.tracks) track.enabled = false;
    return true;
  }

  resume(id) {
    if (id !== this.id || !this.ready) return;
    if (this.tracks.some((track) => track.readyState !== "live"))
      return this.fail();
    for (const track of this.tracks) track.enabled = true;
    this.speaker.muted = false;
  }

  fail() {
    if (this.closed) return;
    this.close();
    this.failed();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    clearTimeout(this.timer);
    this.cancelIce?.();
    for (const track of this.tracks) {
      track.enabled = false;
      track.stop();
    }
    this.speaker.muted = true;
    this.speaker.pause();
    this.speaker.srcObject = null;
    try {
      if (this.events?.readyState === "open")
        this.events.send(JSON.stringify({ type: "session.close" }));
    } catch {
      // A channel can disappear between reading its state and sending.
    }
    this.connection.close();
  }
}
if (typeof module !== "undefined") module.exports = LivePeer;
