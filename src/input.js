/**
 * Keyboard, and the touch controls: the first version's floating joystick on the left (up for gas,
 * down to brake, left and right to steer), and the owner's red boost arrow on the right.
 * Exposes { steer: -1..1, gas, brake, boost, tap (something was just pressed) }.
 */
const DEAD = 0.07; // stick dead zone, as a fraction of its radius
const FULL = 0.65; // the stick this far over is full steer
const STICK_GAIN = 1.1; // the touch stick turns this much harder than the keys at the same tilt
const CURVE = 0.6; // < 1: a small tilt already steers hard (steer = share ** CURVE)
const GAS_Y = -0.3; // push up past this for gas
const BRAKE_Y = 0.35; // pull down past this to brake

export class Input {
  constructor() {
    this.keys = new Set();
    this.state = { steer: 0, gas: false, brake: false, boost: false };
    this.held = { gas: false, brake: false, boost: false };
    this.onPause = null;
    // a fresh press of anything (not one still held): what gets the rider up again after a fall
    this.taps = 0;
    addEventListener('keydown', (e) => { if (!e.repeat && !['Escape', 'p', 'P'].includes(e.key)) this.taps++; });
    addEventListener('pointerdown', (e) => { if (!e.target.closest?.('button')) this.taps++; }, true);
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') this.onPause && this.onPause();
      this.keys.add(e.key.toLowerCase());
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); this.releaseStick(); });

    // the joystick rests at the bottom left; a thumb anywhere low on the left grabs it there
    this.stick = { id: null, cx: 0, cy: 0, x: 0, y: 0 };
    this.zone = document.getElementById('stickzone');
    this.stickEl = document.getElementById('stick');
    if (this.zone && this.stickEl) {
      this.knob = this.stickEl.querySelector('.knob');
      const s = this.stick, z = this.zone;
      const radius = () => this.stickEl.offsetWidth / 2;
      const move = (e) => {
        if (e.pointerId !== s.id) return;
        e.preventDefault();
        const r = radius();
        let dx = e.clientX - s.cx, dy = e.clientY - s.cy;
        const len = Math.hypot(dx, dy);
        if (len > r) { dx *= r / len; dy *= r / len; }
        s.x = dx / r;
        s.y = dy / r;
        this.knob.style.setProperty('--kx', `${dx}px`);
        this.knob.style.setProperty('--ky', `${dy}px`);
        this.stickEl.classList.toggle('gas', s.y < GAS_Y);
        this.stickEl.classList.toggle('brake', s.y > BRAKE_Y);
      };
      const end = (e) => { if (e.pointerId === s.id) this.releaseLean(); };
      z.addEventListener('pointerdown', (e) => {
        if (s.id !== null) return;
        e.preventDefault();
        try { z.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        const r = radius(), pad = 10, zr = z.getBoundingClientRect();
        s.id = e.pointerId;
        s.cx = Math.min(Math.max(e.clientX, zr.left + r + pad), zr.right - r - pad);
        s.cy = Math.min(Math.max(e.clientY, zr.top + r + pad), zr.bottom - r - pad);
        Object.assign(this.stickEl.style, { left: `${s.cx - zr.left}px`, top: `${s.cy - zr.top}px`, bottom: 'auto' });
        this.stickEl.classList.add('on');
        move(e);
      });
      z.addEventListener('pointermove', move);
      z.addEventListener('pointerup', end);
      z.addEventListener('pointercancel', end);
      z.addEventListener('lostpointercapture', end);
      z.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    // boost: a thumb anywhere on the right half (it only fires once the tank is full)
    this.boostId = null;
    this.throttleEl = document.getElementById('throttle');
    if (this.throttleEl) {
      const z = this.throttleEl;
      const end = (e) => { if (e.pointerId === this.boostId) this.releaseBoost(); };
      z.addEventListener('pointerdown', (e) => {
        if (this.boostId !== null) return;
        e.preventDefault();
        try { z.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        this.boostId = e.pointerId;
        this.held.boost = true;
        z.classList.add('go');
      });
      z.addEventListener('pointerup', end);
      z.addEventListener('pointercancel', end);
      z.addEventListener('lostpointercapture', end);
      z.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  }

  /** Lets go of everything the thumbs hold (the ride ended, or the window lost focus). */
  releaseStick() {
    this.releaseLean();
    this.releaseBoost();
  }
  releaseLean() {
    const s = this.stick;
    s.id = null;
    s.x = s.y = 0;
    if (!this.stickEl) return;
    Object.assign(this.stickEl.style, { left: '', top: '', bottom: '' });
    this.stickEl.classList.remove('on', 'gas', 'brake');
    this.knob.style.setProperty('--kx', '0px');
    this.knob.style.setProperty('--ky', '0px');
  }
  releaseBoost() {
    this.boostId = null;
    this.held.boost = false;
    if (this.throttleEl) this.throttleEl.classList.remove('go');
  }
  read() {
    const k = this.keys, s = this.stick;
    const left = k.has('a') || k.has('arrowleft');
    const right = k.has('d') || k.has('arrowright');
    let target = (right ? 1 : 0) - (left ? 1 : 0);
    // stick steering is analog, with a dead zone so pushing straight up doesn't drift
    if (!target && Math.abs(s.x) > DEAD) target = Math.sign(s.x) * Math.min(1, (Math.abs(s.x) - DEAD) / (FULL - DEAD)) ** CURVE * STICK_GAIN;
    // ease steering a little so thumbs and key taps aren't twitchy
    this.state.steer += (target - this.state.steer) * 0.5;
    if (Math.abs(this.state.steer) < 0.01) this.state.steer = 0;
    this.state.gas = k.has('w') || k.has('arrowup') || s.y < GAS_Y;
    this.state.brake = k.has('s') || k.has('arrowdown') || k.has(' ') || s.y > BRAKE_Y;
    this.state.boost = this.held.boost || k.has('shift');
    this.state.tap = this.taps > 0;
    this.taps = 0;
    return this.state;
  }
}
