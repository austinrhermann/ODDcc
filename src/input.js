/**
 * Keyboard, and the painted touch controls: lean arrows on the left, and a throttle stick on the
 * right (a thumb down is gas, pulled back is brake, slid up is boost). Exposes { steer: -1..1, gas, brake, boost }.
 */
const DEAD = 0.15; // lean dead zone, as a share of the distance from the middle to an arrow
const FULL = 0.85; // a thumb this far out (same share) leans all the way
const STICK_UP = 0.6; // throttle: slide this far up from where the thumb landed to boost, in up-arrow heights
const STICK_BACK = 0.4; // and pull back this far to brake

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

    // lean: a thumb anywhere low on the left; how far it sits left or right of the middle of the two
    // arrows is how hard the bike leans, so it can slide between them
    this.lean = { id: null, x: 0 };
    this.steerEl = document.getElementById('steer');
    if (this.steerEl) {
      const z = this.steerEl;
      const [al, ar] = z.querySelectorAll('.arr');
      const move = (e) => {
        if (e.pointerId !== this.lean.id) return;
        e.preventDefault();
        const a = al.getBoundingClientRect(), b = ar.getBoundingClientRect();
        const cl = a.left + a.width / 2, cr = b.left + b.width / 2;
        const x = Math.max(-1, Math.min(1, (e.clientX - (cl + cr) / 2) / ((cr - cl) / 2)));
        this.lean.x = x;
        z.classList.toggle('l', x < -DEAD);
        z.classList.toggle('r', x > DEAD);
      };
      const end = (e) => { if (e.pointerId === this.lean.id) this.releaseStick(); };
      z.addEventListener('pointerdown', (e) => {
        if (this.lean.id !== null) return;
        e.preventDefault();
        try { z.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        this.lean.id = e.pointerId;
        move(e);
      });
      z.addEventListener('pointermove', move);
      z.addEventListener('pointerup', end);
      z.addEventListener('pointercancel', end);
      z.addEventListener('lostpointercapture', end);
      z.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // throttle: measured from where the thumb landed, so it works wherever on the right it comes down
    this.stick = { id: null, y0: 0 };
    this.throttleEl = document.getElementById('throttle');
    if (this.throttleEl) {
      const z = this.throttleEl, arrow = z.querySelector('.up');
      const move = (e) => {
        if (e.pointerId !== this.stick.id) return;
        e.preventDefault();
        const dy = (this.stick.y0 - e.clientY) / (arrow.getBoundingClientRect().height || 80);
        const h = this.held;
        h.brake = dy < -STICK_BACK;
        h.gas = !h.brake;
        h.boost = dy > STICK_UP;
        z.classList.toggle('go', h.gas);
        z.classList.toggle('back', h.brake);
        z.classList.toggle('up', h.boost);
      };
      const end = (e) => { if (e.pointerId === this.stick.id) this.releaseThrottle(); };
      z.addEventListener('pointerdown', (e) => {
        if (this.stick.id !== null) return;
        e.preventDefault();
        try { z.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        this.stick.id = e.pointerId;
        this.stick.y0 = e.clientY;
        move(e);
      });
      z.addEventListener('pointermove', move);
      z.addEventListener('pointerup', end);
      z.addEventListener('pointercancel', end);
      z.addEventListener('lostpointercapture', end);
      z.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  }

  /** Lets go of everything the thumbs hold (the ride ended, or the window lost focus). */
  releaseStick() {
    this.lean.id = null;
    this.lean.x = 0;
    if (this.steerEl) this.steerEl.classList.remove('l', 'r');
    this.releaseThrottle();
  }

  releaseThrottle() {
    this.stick.id = null;
    this.held.gas = this.held.brake = this.held.boost = false;
    if (this.throttleEl) this.throttleEl.classList.remove('go', 'back', 'up');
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
