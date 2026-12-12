/**
 * Keyboard, and the painted touch controls: a stick on the left, the up arrow (gas) over the lean
 * arrows (push up for gas, slide left and right to lean, pull down to brake), and the boost arrow on
 * the right. Exposes { steer: -1..1, gas, brake, boost }.
 */
const DEAD = 0.15; // lean dead zone, as a share of the distance from the middle to an arrow
const FULL = 0.85; // a thumb this far out (same share) leans all the way
const STICK_UP = 0.3; // push this far up from where the thumb landed for gas, in arrow heights
const STICK_BACK = 0.45; // and pull down this far to brake

export class Input {
  constructor() {
    this.keys = new Set();
    this.state = { steer: 0, gas: false, brake: false, boost: false };
    this.held = { gas: false, brake: false, boost: false };
    this.onPause = null;
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') this.onPause && this.onPause();
      this.keys.add(e.key.toLowerCase());
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); this.releaseStick(); });

    // the left stick: how far the thumb sits left or right of the middle of the two lean arrows is how
    // hard the bike leans, so it can slide between them; up and down are measured from where it
    // landed (landing on the up arrow, above the lean arrows, is gas straight away)
    this.lean = { id: null, x: 0, y0: 0, up: false };
    this.steerEl = document.getElementById('steer');
    if (this.steerEl) {
      const z = this.steerEl;
      const al = z.querySelector('.arr.l'), ar = z.querySelector('.arr.r');
      const move = (e) => {
        if (e.pointerId !== this.lean.id) return;
        e.preventDefault();
        const a = al.getBoundingClientRect(), b = ar.getBoundingClientRect();
        const cl = a.left + a.width / 2, cr = b.left + b.width / 2;
        const x = Math.max(-1, Math.min(1, (e.clientX - (cl + cr) / 2) / ((cr - cl) / 2)));
        this.lean.x = x;
        const dy = (this.lean.y0 - e.clientY) / (a.height || 70);
        const h = this.held;
        h.brake = dy < -STICK_BACK;
        h.gas = !h.brake && (this.lean.up || dy > STICK_UP);
        if (dy > STICK_UP) this.lean.up = true; // once pushed up it stays on gas until pulled back down
        if (h.brake) this.lean.up = false;
        z.classList.toggle('l', x < -DEAD);
        z.classList.toggle('r', x > DEAD);
        z.classList.toggle('go', h.gas);
        z.classList.toggle('back', h.brake);
      };
      const end = (e) => { if (e.pointerId === this.lean.id) this.releaseLean(); };
      z.addEventListener('pointerdown', (e) => {
        if (this.lean.id !== null) return;
        e.preventDefault();
        try { z.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        this.lean.id = e.pointerId;
        this.lean.y0 = e.clientY;
        this.lean.up = e.clientY < al.getBoundingClientRect().top; // came down on the gas arrow
        move(e);
      });
      z.addEventListener('pointermove', move);
      z.addEventListener('pointerup', end);
      z.addEventListener('pointercancel', end);
      z.addEventListener('lostpointercapture', end);
      z.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    // boost: a thumb anywhere low on the right (it only fires once the tank is full)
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
    this.lean.id = null;
    this.lean.x = 0;
    this.lean.up = false;
    this.held.gas = this.held.brake = false;
    if (this.steerEl) this.steerEl.classList.remove('l', 'r', 'go', 'back');
  }
  releaseBoost() {
    this.boostId = null;
    this.held.boost = false;
    if (this.throttleEl) this.throttleEl.classList.remove('go');
  }
  read() {
    const k = this.keys, h = this.held;
    const left = k.has('a') || k.has('arrowleft');
    const right = k.has('d') || k.has('arrowright');
    let target = (right ? 1 : 0) - (left ? 1 : 0);
    const lx = this.lean.x;
    if (!target && Math.abs(lx) > DEAD) target = Math.sign(lx) * Math.min(1, (Math.abs(lx) - DEAD) / (FULL - DEAD));
    // ease steering a little so thumbs and key taps aren't twitchy
    this.state.steer += (target - this.state.steer) * 0.35;
    if (Math.abs(this.state.steer) < 0.01) this.state.steer = 0;
    this.state.gas = k.has('w') || k.has('arrowup') || h.gas;
    this.state.brake = k.has('s') || k.has('arrowdown') || k.has(' ') || h.brake;
    this.state.boost = h.boost || k.has('shift');
    return this.state;
  }
}
