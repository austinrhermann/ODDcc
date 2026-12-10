/** Keyboard + one floating thumb joystick and a boost button. Exposes { steer: -1..1, gas, brake, boost }. */
const DEAD = 0.14; // stick dead zone, as a fraction of its radius
const GAS_Y = -0.3; // push up past this for gas
const BRAKE_Y = 0.35; // pull down past this to brake

export class Input {
  constructor() {
    this.keys = new Set();
    this.stick = { id: null, cx: 0, cy: 0, x: 0, y: 0 };
    this.state = { steer: 0, gas: false, brake: false, boost: false };
    // boost button (bottom right): held with the right thumb while the left one steers
    this.boostHeld = false;
    this.boostEl = document.getElementById('boost');
    if (this.boostEl) {
      const b = this.boostEl;
      const down = (e) => { e.preventDefault(); this.boostHeld = true; b.classList.add('held'); try { b.setPointerCapture(e.pointerId); } catch { /* gone */ } };
      const up = () => { this.boostHeld = false; b.classList.remove('held'); };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    this.onPause = null;
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') this.onPause && this.onPause();
      this.keys.add(e.key.toLowerCase());
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); this.releaseStick(); this.boostHeld = false; });

    // The stick rests at the bottom left; a touch anywhere in the lower part of the screen grabs it there.
    this.zone = document.getElementById('touch');
    this.stickEl = document.getElementById('stick');
    this.knob = this.stickEl.querySelector('.knob');
    const s = this.stick;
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
    const end = (e) => { if (e.pointerId === s.id) this.releaseStick(); };
    this.zone.addEventListener('pointerdown', (e) => {
      if (s.id !== null) return;
      e.preventDefault();
      try { this.zone.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      const r = radius(), pad = 10, z = this.zone.getBoundingClientRect();
      s.id = e.pointerId;
      s.cx = Math.min(Math.max(e.clientX, z.left + r + pad), z.right - r - pad);
      s.cy = Math.min(Math.max(e.clientY, z.top + r + pad), z.bottom - r - pad);
      // #stick is positioned inside the zone
      Object.assign(this.stickEl.style, { left: `${s.cx - z.left}px`, top: `${s.cy - z.top}px`, bottom: 'auto' });
      this.stickEl.classList.add('on');
      move(e);
    });
    this.zone.addEventListener('pointermove', move);
    this.zone.addEventListener('pointerup', end);
    this.zone.addEventListener('pointercancel', end);
    this.zone.addEventListener('lostpointercapture', end);
    this.zone.addEventListener('contextmenu', (e) => e.preventDefault());
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  }

  releaseStick() {
    const s = this.stick;
    s.id = null;
    s.x = s.y = 0;
    if (!this.stickEl) return;
    Object.assign(this.stickEl.style, { left: '', top: '', bottom: '' });
    this.stickEl.classList.remove('on', 'gas', 'brake');
    this.knob.style.setProperty('--kx', '0px');
    this.knob.style.setProperty('--ky', '0px');
  }

  read() {
    const k = this.keys, s = this.stick;
    const left = k.has('a') || k.has('arrowleft');
    const right = k.has('d') || k.has('arrowright');
    let target = (right ? 1 : 0) - (left ? 1 : 0);
    // stick steering is analog, with a dead zone so pushing straight up doesn't drift
    if (!target && Math.abs(s.x) > DEAD) target = Math.sign(s.x) * Math.min(1, (Math.abs(s.x) - DEAD) / (0.85 - DEAD));
    // ease steering a little so thumbs and key taps aren't twitchy
    this.state.steer += (target - this.state.steer) * 0.35;
    if (Math.abs(this.state.steer) < 0.01) this.state.steer = 0;
    this.state.gas = k.has('w') || k.has('arrowup') || s.y < GAS_Y;
    this.state.brake = k.has('s') || k.has('arrowdown') || k.has(' ') || s.y > BRAKE_Y;
    this.state.boost = this.boostHeld || k.has('shift');
    return this.state;
  }
}
