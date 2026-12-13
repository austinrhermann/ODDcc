// The soundtrack: the owner's REFOCC track, cut on its bar lines into loops that build with the ride.
// public/assets/music/music.m4a holds both parts of the song back to back: part A (the low-energy half,
// 174 BPM, 40 bars) then part B (the high-energy finale, 172 BPM, 40 bars and the song's ending).
// Each part has three loops: 16 bars, 16 bars, then 8 bars at its loudest. The menus loop A's first 16
// bars; a ride moves up through the loops as it nears the delivery (never back down, and skipping
// ahead if the rider outruns them), so the finale plays on the run to the off-ramp. Every switch is where a
// loop ends, on the beat, and leaving a ride plays the song's ending before the menu loop comes back.
// Cut from REFOCC.m4a (48 kHz): part A is 0.518 s + 40 bars at 174.04 BPM, part B runs from 62.902 s
// to 121.6 s with a 0.4 s fade; both start just before a downbeat's attack.

const URL_MUSIC = 'assets/music/music.m4a';
const BAR_A = 240 / 174.04; // s per bar, part A
const BAR_B = 240 / 172.0; // s per bar, part B
const B_AT = 55.159729; // s into the file where part B starts (part A is exactly 40 bars)
const OUT_LEN = 2.884; // s: part B's last bar and the decay after it
// [start s, length s] of each loop in the file, low to high energy
const LOOPS = [
  [0, 16 * BAR_A], // A1: the groove, also the menus
  [16 * BAR_A, 16 * BAR_A], // A2: the brighter half of part A, ending on its break
  [32 * BAR_A, 8 * BAR_A], // A3: part A at full tilt
  [B_AT, 16 * BAR_B], // B1: the finale starts
  [B_AT + 16 * BAR_B, 16 * BAR_B], // B2
  [B_AT + 32 * BAR_B, 8 * BAR_B], // B3: the peak, for the run to the off-ramp
];
const OUTRO = [B_AT + 40 * BAR_B, OUT_LEN];
// share of the ride (on-ramp top to delivery) at which each loop becomes the one to move up to
const AT = [0, 0.14, 0.3, 0.45, 0.62, 0.8];
const AHEAD = 2; // s: loops are queued this far ahead, so a slow frame never leaves a gap
const EDGE = 0.004; // s fade on every cut, so loop seams don't click
const PAUSE_DUCK = 0.45; // gain while paused

export class Music {
  constructor() {
    this.volume = 0.7;
    this.ctx = null;
    this.buf = null;
    this.mode = 'menu';
    this.target = 0; // the loop the ride has earned
    this.cur = -1; // loop playing (-1 none, 6 the outro)
    this.queue = []; // scheduled { node, gain, t0, t1, loop }
    this.nextT = 0;
    this.load();
    // browsers only let sound start from a tap or a key
    const unlock = () => this.unlock();
    for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, unlock, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend();
      else if (this.unlocked) this.ctx.resume();
    });
  }

  async load() {
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
      this.setVolume(this.volume);
      const data = await (await fetch(URL_MUSIC)).arrayBuffer();
      this.buf = await new Promise((ok, no) => this.ctx.decodeAudioData(data, ok, no));
    } catch (e) {
      console.warn('music off:', e);
    }
  }

  unlock() {
    if (!this.ctx || this.ctx.state === 'running' && this.unlocked) return;
    this.unlocked = true;
    this.ctx.resume();
  }

  /** 0..1 from the settings slider; heard on a curve, so the low half of the slider is usable. */
  setVolume(v) {
    this.volume = v;
    if (this.out) this.out.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.05);
  }

  /**
   * Call every frame. mode is 'menu' or 'ride'; progress is the share of the ride done (0..1).
   * paused ducks the music under the pause menu.
   */
  update(mode, progress = 0, paused = false) {
    if (!this.buf || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (mode !== this.mode) {
      const was = this.mode;
      this.mode = mode;
      if (mode === 'ride') this.target = 0;
      // out of a ride that got past the groove: the song's ending, then the menu loop
      else if (was === 'ride' && this.cur > 0) this.cutTo(6);
    }
    if (mode === 'ride') {
      let t = 0;
      while (t < AT.length - 1 && progress >= AT[t + 1]) t++;
      this.target = Math.max(this.target, t);
    }
    this.out.gain.setTargetAtTime(this.volume * this.volume * (paused ? PAUSE_DUCK : 1), now, 0.15);
    if (this.nextT < now + 0.05) this.nextT = now + 0.05; // first start, or after the tab slept
    while (this.nextT < now + AHEAD) this.play(this.pick(), this.nextT);
    this.queue = this.queue.filter((q) => q.t1 > now);
  }

  /** A ride starts: back to the groove, through the song's ending if the last ride got past it. */
  newRide() {
    if (this.buf && this.ctx.state === 'running' && this.cur > 0 && this.cur !== 6) this.cutTo(6);
    this.mode = 'ride';
    this.target = 0;
  }

  /** The loop to play after the current one ends. */
  pick() {
    if (this.mode === 'menu' || this.cur < 0 || this.cur === 6) return 0;
    return Math.max(this.cur, this.mode === 'ride' ? this.target : 0);
  }

  play(loop, t) {
    const [off, len] = loop === 6 ? OUTRO : LOOPS[loop];
    const node = this.ctx.createBufferSource();
    node.buffer = this.buf;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + EDGE);
    gain.gain.setValueAtTime(1, t + len - EDGE);
    gain.gain.linearRampToValueAtTime(0, t + len);
    node.connect(gain).connect(this.out);
    node.start(t, off, len);
    this.queue.push({ node, gain, t0: t, t1: t + len, loop });
    this.cur = loop;
    this.nextT = t + len;
  }

  /** Drop what's queued and play `loop` from the next bar line of what's playing now. */
  cutTo(loop) {
    const now = this.ctx.currentTime + 0.08;
    const on = this.queue.find((q) => q.t0 <= now && q.t1 > now);
    let at = now;
    if (on) {
      const bar = on.loop >= 3 ? BAR_B : BAR_A;
      at = on.t0 + Math.ceil((now - on.t0) / bar) * bar;
      if (at >= on.t1 - 1e-3) at = on.t1;
    }
    for (const q of this.queue) {
      if (q.t0 >= at) { q.node.stop(); q.node.disconnect(); continue; }
      if (q.t1 > at) {
        q.gain.gain.cancelScheduledValues(at - EDGE);
        q.gain.gain.setValueAtTime(1, at - EDGE);
        q.gain.gain.linearRampToValueAtTime(0, at);
        q.node.stop(at + 0.01);
        q.t1 = at;
      }
    }
    this.queue = this.queue.filter((q) => q.t0 < at);
    this.play(loop, at);
  }
}
