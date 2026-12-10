/** Keyboard + on-screen thumb buttons. Exposes { steer: -1..1, gas, brake }. */
export class Input {
  constructor() {
    this.keys = new Set();
    this.touch = { left: false, right: false, gas: false, brake: false };
    this.state = { steer: 0, gas: false, brake: false };
    this.onPause = null;
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') this.onPause && this.onPause();
      this.keys.add(e.key.toLowerCase());
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); for (const k in this.touch) this.touch[k] = false; });

    const pointers = new Map();
    document.querySelectorAll('#touch button').forEach((b) => {
      const key = b.dataset.key;
      const down = (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } pointers.set(e.pointerId, key); this.touch[key] = true; b.classList.add('on'); };
      const up = (e) => {
        e.preventDefault();
        pointers.delete(e.pointerId);
        if (![...pointers.values()].includes(key)) { this.touch[key] = false; b.classList.remove('on'); }
      };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    });
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  }

  read() {
    const k = this.keys, t = this.touch;
    const left = k.has('a') || k.has('arrowleft') || t.left;
    const right = k.has('d') || k.has('arrowright') || t.right;
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    // ease steering a little so taps on phones aren't twitchy
    this.state.steer += (target - this.state.steer) * 0.35;
    if (Math.abs(this.state.steer) < 0.01) this.state.steer = 0;
    this.state.gas = k.has('w') || k.has('arrowup') || t.gas;
    this.state.brake = k.has('s') || k.has('arrowdown') || k.has(' ') || t.brake;
    return this.state;
  }
}
