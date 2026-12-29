// The sun's (or moon's) shadows, in two maps laid side by side in one texture (three's SunLight and its
// two-stage shader): a small sharp box round the courier, so the bike's shadow meets its tyres, and a
// long wide one that takes in the road, the buildings either side and the towers far ahead. Each fades
// out at its rim (the sharp one into the long one, the long one into the haze), so no shadow pops in or
// is cut off in a straight line.
import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js';

// the boxes, in m: half their width, and how far they reach behind and ahead of the courier. What's in
// the sharp one is drawn twice, so a phone's is only as big as the bike and what's right round it
const PHONE = matchMedia('(pointer: coarse)').matches;
const NEAR_BOX = PHONE ? { side: 15, back: 11, ahead: 18 } : { side: 36, back: 28, ahead: 44 };
const FAR_BOX = { side: 130, back: 45, ahead: 285 };
// a phone draws the long map every other frame (what's in it is far off and mostly still, and it's looked up
// from where it was drawn, so it holds its place); the sharp one is new every frame
const FAR_EVERY = PHONE ? 2 : 1;
// how far off the picture uses each: [starts to fade, gone] in m from the camera
const NEAR_FADE = PHONE ? [14, 19] : [24, 32], FAR_FADE = [200, 280];
const RIM = 0.08; // share of a box's width its rim fades over
const TURN = 0.05; // rad steps the boxes turn in with the road
const SUN_DIST = 420, DEPTH = 900; // m: the light stands this far off (clear of the tallest towers), and sees this deep
// how far a surface has to be behind another to be in its shadow, m along the light, and pushed out along
// its own normal, m. Small, or a shadow starts a foot away from what casts it; the long map's texels are
// coarser, so it needs FAR_BIAS times as much
const BIAS = 0.03, NORMAL_BIAS = 0.03, FAR_BIAS = 7;

// three's two-stage lookup, with the rims faded and the bias set per map
const PARS = 'shadowmap_pars_fragment';
const swap = (a, b) => {
  const src = THREE.ShaderChunk[PARS];
  if (!src.includes(a)) throw new Error('sunshadow.js: three has changed its sun shadow shader');
  THREE.ShaderChunk[PARS] = src.replace(a, b);
};
swap('float cascadeShadow = getShadow(', /* glsl */ `float _far = i > 0 ? ${FAR_BIAS.toFixed(1)} : 1.0;
					vec4 _p = vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * sunLightShadow.shadowNormalBias * _far, 1.0 );
					vec4 _c = sunShadowMatrix[ cascadeOffset + i ] * _p;
					vec2 _tile = abs( vec2( _c.x * float( SUN_LIGHT_CASCADES ) - float( i ), _c.y ) - 0.5 );
					float _rim = smoothstep( 0.5 - ${RIM}, 0.49, max( _tile.x, _tile.y ) );
					if ( _rim >= 1.0 ) continue;
					float cascadeShadow = getShadow(`);
swap('sunLightShadow.shadowBias,', 'sunLightShadow.shadowBias * _far,');
swap('sunShadowMatrix[ cascadeOffset + i ] * shadowWorldPosition', '_c');
swap('smoothstep( cascade.z, cascade.y, viewDepth ) )', 'max( _rim, smoothstep( cascade.z, cascade.y, viewDepth ) ) )');

class RoadShadow extends SunLightShadow {
  constructor() {
    super();
    this.camera.layers.enable(1); // and what's there only to cast (World.update)
    this.bias = -BIAS / DEPTH;
    this.normalBias = NORMAL_BIAS;
    this.target = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 0, 1);
    this.right = new THREE.Vector3(1, 0, 0);
    this.sun = new THREE.Vector3(0, 1, 0);
    this._p = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    // (the long map is looked up everywhere, so it's there under the sharp one's rim)
    this._cascadeData[0].set(-1e10, NEAR_FADE[1], NEAR_FADE[0], 0);
    this._cascadeData[1].set(-1e10, FAR_FADE[1], FAR_FADE[0], 0);
    [NEAR_BOX, FAR_BOX].forEach((b, i) => {
      const c = this._cameras[i];
      c.left = -b.side; c.right = b.side; c.top = b.ahead; c.bottom = -b.back; c.near = 1; c.far = DEPTH;
      c.updateProjectionMatrix();
    });
  }

  /** Once a frame, before drawing: whether the long map is due (or its texture was just made or resized). */
  turn() {
    const key = `${this.mapSize.x}x${this.mapSize.y}`, map = this.map;
    const both = (this.tick = (this.tick || 0) + 1) % FAR_EVERY === 0 || !map || this.key !== key;
    this._viewportCount = both ? 2 : 1;
    if (map) {
      this.key = key;
      // three clears the whole texture first: held to the sharp map's half, the long one's stays
      map.scissorTest = !both;
      map.scissor.set(0, 0, this.mapSize.x, this.mapSize.y);
    }
  }

  /** Called by three before it draws the maps: put both boxes on the courier, slid in whole texels. */
  updateMatrices() {
    const { up, right: r, sun, _p: p } = this, W = this.mapSize.x, H = this.mapSize.y;
    const inX = 2 / W, inY = 2 / H; // the filter mustn't read across from one map into the other
    this._m.makeBasis(r, up, sun);
    this._cameras.forEach((c, i) => {
      if (i >= this._viewportCount) return; // the long map keeps last frame's picture and place
      this._viewports[i].set(i + inX, inY, 1 - 2 * inX, 1 - 2 * inY);
      const tr = (c.right - c.left) / (W - 4), tu = (c.top - c.bottom) / (H - 4);
      const a = this.target.dot(r), b = this.target.dot(up);
      p.copy(this.target).addScaledVector(r, Math.round(a / tr) * tr - a).addScaledVector(up, Math.round(b / tu) * tu - b);
      c.position.copy(p).addScaledVector(sun, SUN_DIST);
      c.quaternion.setFromRotationMatrix(this._m);
      c.updateMatrixWorld();
      this._updateMatrix(c, this._matrices[i], this._frustums[i], this._viewports[i]);
    });
  }
}

export class RoadSun extends SunLight {
  constructor() {
    super(0xffffff, 3);
    this.shadow.dispose();
    this.shadow = new RoadShadow();
    this.castShadow = true;
  }

  /**
   * Put the shadow boxes on the courier, their long side pointing `ahead` (a direction on the ground,
   * the way the camera looks). `sun` is the way to the light. They turn in steps of TURN and slide in
   * whole texels, so shadows hold still on the ground instead of crawling and shimmering.
   */
  follow(target, ahead, sun) {
    const sh = this.shadow, up = sh.up;
    if (ahead && (ahead.x || ahead.z)) {
      const yaw = Math.round(Math.atan2(ahead.x, ahead.z) / TURN) * TURN;
      up.set(Math.sin(yaw), 0, Math.cos(yaw));
    }
    // the box's 'up' is the road ahead, squared off against the sun's direction
    up.addScaledVector(sun, -up.dot(sun));
    if (up.lengthSq() < 1e-6) up.set(1, 0, 0).addScaledVector(sun, -sun.x);
    up.normalize();
    sh.right.crossVectors(up, sun).normalize();
    sh.sun.copy(sun);
    sh.turn();
    sh.target.copy(target);
    this.position.copy(sun); // three reads the light's direction off its position
    this.updateMatrixWorld();
  }
}
