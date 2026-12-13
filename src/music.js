// The soundtrack: the owner's two tracks, REFOCC and Race Line Break, taking turns ride by ride, each
// cut on its bar lines into loops that build with the ride. (The rest of this note is about REFOCC.)
// public/assets/music/music.m4a holds both parts of the song back to back: part A (the low-energy half,
// 174 BPM, 40 bars) then part B (the high-energy finale, 172 BPM, 40 bars and the song's ending).
// Each part has three loops: 16 bars, 16 bars, then 8 bars at its loudest. The menus loop A's first 16
// bars; a ride moves up through the loops as it nears the delivery (never back down, and skipping
// ahead if the rider outruns them), so the finale plays on the run to the off-ramp. Every switch is where a
// loop ends, on the beat, and leaving a ride plays the song's ending before the menu loop comes back.
// Cut from REFOCC.m4a (48 kHz): part A is 0.518 s + 40 bars at 174.04 BPM, part B runs from 62.902 s
// to 121.6 s with a 0.4 s fade; both start just before a downbeat's attack.

const BAR_A = 240 / 174.04; // s per bar, REFOCC part A
const BAR_B = 240 / 172.0; // s per bar, REFOCC part B
const B_AT = 55.159729; // s into music.m4a where part B starts (part A is exactly 40 bars)
const BAR_R = 240 / 174; // s per bar, Race Line Break
// each track: its file, its loops low to high energy ([start s, length s, s per bar]), its ending,
// and the share of the ride (on-ramp top to delivery) at which each loop becomes the one to move up to
const TRACKS = [
  {
    url: 'assets/music/music.m4a', // REFOCC
    loops: [
      [0, 16 * BAR_A, BAR_A], // A1: the groove, also the menus
      [16 * BAR_A, 16 * BAR_A, BAR_A], // A2: the brighter half of part A, ending on its break
      [32 * BAR_A, 8 * BAR_A, BAR_A], // A3: part A at full tilt
      [B_AT, 16 * BAR_B, BAR_B], // B1: the finale starts
      [B_AT + 16 * BAR_B, 16 * BAR_B, BAR_B], // B2
      [B_AT + 32 * BAR_B, 8 * BAR_B, BAR_B], // B3: the peak, for the run to the off-ramp
    ],
    outro: [B_AT + 40 * BAR_B, 2.884, BAR_B], // part B's last bar and the decay after it
    at: [0, 0.08, 0.17, 0.27, 0.38, 0.5], // the peak from halfway
  },
  {
    // Race Line Break, cut from the owner's mp3 at its first downbeat (0.022 s): 174 BPM, three
    // 16-bar phrases of its lower half (the third ends on the pickup into the top), then its bright
    // 16 bars, then the ending
    url: 'assets/music/race_line_break.m4a',
    loops: [[0, 16 * BAR_R, BAR_R], [16 * BAR_R, 16 * BAR_R, BAR_R], [32 * BAR_R, 16 * BAR_R, BAR_R], [48 * BAR_R, 16 * BAR_R, BAR_R]],
    outro: [64 * BAR_R, 1.746, BAR_R],
    at: [0, 0.17, 0.34, 0.5], // the bright section from halfway
  },
];
const OUT = -1; // the loop index that means a track's ending
const AHEAD = 2; // s: loops are queued this far ahead, so a slow frame never leaves a gap
const EDGE = 0.004; // s fade on every cut, so loop seams don't click
const PAUSE_DUCK = 0.45; // gain while paused

export class Music {
  constructor() {
    this.volume = 0.7;
    this.ctx = null;
    this.bufs = [];
    this.mode = 'menu';
    this.track = 0; // the ride's track (the menus are always REFOCC's groove)
    this.rides = 0;
    this.target = 0; // the loop the ride has earned
    this.cur = null; // { tr, i } playing (i = OUT for a track's ending)
    this.queue = []; // scheduled { node, gain, t0, t1, seg, bar }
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
      // one after the other: the menus' track first
      for (let i = 0; i < TRACKS.length; i++) {
        const data = await (await fetch(TRACKS[i].url)).arrayBuffer();
        this.bufs[i] = await new Promise((ok, no) => this.ctx.decodeAudioData(data, ok, no));
      }
    } catch (e) {
      console.warn('music:', e);
    }
  }

  get buf() { return this.bufs[0]; }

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
      // out of a ride that got past the menus' groove: the song's ending, then the menu loop
      else if (was === 'ride' && this.cur && this.cur.i !== OUT && (this.cur.tr !== 0 || this.cur.i > 0)) this.cutTo({ tr: this.cur.tr, i: OUT });
    }
    if (mode === 'ride') {
      const at = TRACKS[this.track].at;
      let t = 0;
      while (t < at.length - 1 && progress >= at[t + 1]) t++;
      this.target = Math.max(this.target, t);
    }
    this.out.gain.setTargetAtTime(this.volume * this.volume * (paused ? PAUSE_DUCK : 1), now, 0.15);
    if (this.nextT < now + 0.05) this.nextT = now + 0.05; // first start, or after the tab slept
    while (this.nextT < now + AHEAD) this.play(this.pick(), this.nextT);
    this.queue = this.queue.filter((q) => q.t1 > now);
  }

  /**
   * A ride starts: the two tracks take turns, ride by ride. Back to the start of this ride's track,
   * through the last song's ending if the last ride got past its first loop.
   */
  newRide() {
    this.rides++;
    this.track = (this.rides - 1) % TRACKS.length;
    if (!this.bufs[this.track]) this.track = 0; // not loaded yet
    this.mode = 'ride';
    this.target = 0;
    if (!this.buf || this.ctx.state !== 'running' || !this.cur) return;
    const c = this.cur;
    if (c.i !== OUT && c.i > 0) this.cutTo({ tr: c.tr, i: OUT });
    else if (c.i !== OUT && c.tr !== this.track) this.cutTo({ tr: this.track, i: 0 }); // same tempo: straight across on the bar
  }

  /** The loop to play after the current one ends. */
  pick() {
    const c = this.cur;
    if (this.mode === 'menu') return { tr: 0, i: 0 };
    if (!c || c.i === OUT || c.tr !== this.track) return { tr: this.track, i: 0 };
    return { tr: c.tr, i: Math.max(c.i, this.target) };
  }

  play(seg, t) {
    const T = TRACKS[seg.tr];
    const [off, len, bar] = seg.i === OUT ? T.outro : T.loops[Math.min(seg.i, T.loops.length - 1)];
    const node = this.ctx.createBufferSource();
    node.buffer = this.bufs[seg.tr];
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + EDGE);
    gain.gain.setValueAtTime(1, t + len - EDGE);
    gain.gain.linearRampToValueAtTime(0, t + len);
    node.connect(gain).connect(this.out);
    node.start(t, off, len);
    this.queue.push({ node, gain, t0: t, t1: t + len, seg, bar });
    this.cur = seg;
    this.nextT = t + len;
  }

  /** Drop what's queued and play `seg` from the next bar line of what's playing now. */
  cutTo(seg) {
    const now = this.ctx.currentTime + 0.08;
    const on = this.queue.find((q) => q.t0 <= now && q.t1 > now);
    let at = now;
    if (on) {
      at = on.t0 + Math.ceil((now - on.t0) / on.bar) * on.bar;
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
    this.play(seg, at);
  }
}
