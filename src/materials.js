import * as THREE from 'three';
import { mulberry32 } from './rng.js';
import { psxUniforms, psxMaterialTextures, WAVE_GLSL, FOAM_MAX } from './psx.js';

/**
 * Port of the REF "Illustration_Sunset" Blender shader group:
 *   color = mix(texture * shadowTint, texture * lightTint, ramp(lighting))
 * Tints are global uniforms so the lighting settings update every material live.
 */
export const toonUniforms = {
  uShadowTint: { value: new THREE.Color(0.18, 0.19, 0.24) },
  uLightTint: { value: new THREE.Color(1.0, 0.92, 0.8) },
  uRampLo: { value: 0.08 },
  uRampHi: { value: 0.85 },
  uPosterize: { value: 5.0 },
  // REF plants are black alpha-mask cards; highway_ref paints their lit tips olive (#7a6b32)
  uFoliageDark: { value: new THREE.Color('#151714') },
  uFoliageLit: { value: new THREE.Color('#7a6b32') },
  // see-through hole around the courier for anything between the camera and the bike (buildings, overpasses)
  uCutOn: { value: 0 },
  // the boost flame's warm light (view space; colour pre-multiplied by strength, black when off)
  uBoostPos: { value: new THREE.Vector3() },
  uBoostCol: { value: new THREE.Color(0, 0, 0) },
  uBoostR: { value: 5 },
  // the courier's headlight, worked out per pixel after the toon ramp so it lights the level in its
  // own warm colour instead of being flattened to the ramp's two tones (view space; colour times
  // strength, black when off). Cone: cosines of the outer and inner edge. Bands > 0 steps it in rings.
  uHeadPos: { value: new THREE.Vector3() },
  uHeadDir: { value: new THREE.Vector3(0, 0, -1) },
  uHeadUp: { value: new THREE.Vector3(0, 1, 0) }, // world up, in view space: the low beam's cut-off
  uHeadCol: { value: new THREE.Color(0, 0, 0) },
  uHeadCone: { value: new THREE.Vector2(0.9, 0.97) },
  uHeadRange: { value: 40 },
  uHeadBands: { value: 0 },
  uCutPx: { value: new THREE.Vector2() },
  uCutR: { value: 100 },
  uCutDepth: { value: 0 },
  // the hole is a cone like the headlight's: round at the rider, widening up the road ahead
  uCutAhead: { value: new THREE.Vector2() },
  uCutR2: { value: 200 },
  uCutDepth2: { value: 0 },
  uTime: { value: 0 },
  // weathering: moss on what faces the sky and creeping up walls, dark drips running down them
  uWeather: { value: 0.6 },
  uWeatherTex: { value: null },
  uMossLit: { value: new THREE.Color('#7a6b32') },
  uMossDk: { value: new THREE.Color('#3f3f24') },
  uGrime: { value: new THREE.Color(0.42, 0.4, 0.35) },
  // weather (weather.js): soaked ground and puddles, rain rippling them, drifting cloud shadows, wind in the plants
  uWet: { value: 0 },
  uRain: { value: 0 },
  uCloud: { value: 0 },
  uCloudOff: { value: new THREE.Vector2() },
  uWind: { value: 0.15 },
  uWindDir: { value: new THREE.Vector2(1, 0) },
  uSkyCol: { value: new THREE.Color(0.6, 0.6, 0.6) },
  // distance haze (HAZE_GLSL): far things fade into the sky colour itself, so they come out of the
  // distance instead of popping in as fog-coloured blocks against a sky of another colour
  uHazeCol: { value: new THREE.Color(0.6, 0.6, 0.6) },
  uHazeNear: { value: 90 }, // m where the haze starts
  uHazeFar: { value: 250 }, // m where everything is sky (the world is built out to ~300 m along the road)
};

/**
 * A hand-painted tiling mask, 256 px: R = moss patches, G = drips (vertical strokes), B = grain.
 * Every stroke is drawn nine times, offset by a tile each way, so the edges wrap.
 */
function weatherTexture() {
  const S = 256;
  const layer = (seed, draw) => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, S, S);
    g.fillStyle = g.strokeStyle = '#fff';
    g.lineCap = 'round';
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      g.save();
      g.translate(ox, oy);
      draw(g, mulberry32(seed));
      g.restore();
    }
    return g.getImageData(0, 0, S, S).data;
  };
  const moss = layer(11, (g, R) => {
    for (let i = 0; i < 34; i++) {
      const x = R() * S, y = R() * S, r = 8 + R() * 26;
      for (let k = 0; k < 7; k++) {
        g.globalAlpha = 0.55 + R() * 0.45;
        g.beginPath();
        g.ellipse(x + (R() - 0.5) * r, y + (R() - 0.5) * r * 0.7, r * (0.4 + R() * 0.5), r * (0.3 + R() * 0.4), R() * 3, 0, Math.PI * 2);
        g.fill();
      }
      // ragged brush edge
      for (let k = 0; k < 10; k++) {
        const a = R() * 6.28, d = r * (0.7 + R() * 0.5);
        g.globalAlpha = 0.8;
        g.lineWidth = 1.5 + R() * 3;
        g.beginPath();
        g.moveTo(x + Math.cos(a) * d * 0.6, y + Math.sin(a) * d * 0.6);
        g.lineTo(x + Math.cos(a) * d * 1.2, y + Math.sin(a) * d * 1.2);
        g.stroke();
      }
    }
  });
  const drip = layer(23, (g, R) => {
    for (let i = 0; i < 70; i++) {
      const x = R() * S, y = R() * S, l = 30 + R() * 180, w = 2 + R() * 7;
      g.globalAlpha = 0.35 + R() * 0.65;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + (R() - 0.5) * 6, y + l * 0.33, x + (R() - 0.5) * 6, y + l * 0.66, x + (R() - 0.5) * 4, y + l);
      g.stroke();
    }
  });
  const grain = layer(37, (g, R) => {
    for (let i = 0; i < 420; i++) {
      g.globalAlpha = 0.3 + R() * 0.7;
      g.beginPath();
      g.ellipse(R() * S, R() * S, 2 + R() * 7, 1.5 + R() * 5, R() * 3, 0, Math.PI * 2);
      g.fill();
    }
  });
  const out = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    out[i * 4] = moss[i * 4];
    out[i * 4 + 1] = drip[i * 4];
    out[i * 4 + 2] = grain[i * 4];
    out[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(out, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
if (typeof document !== 'undefined') toonUniforms.uWeatherTex.value = weatherTexture();

const PUD_CELL = 7; // m: at most one puddle in each square this big
const PUD_SHARE = 0.4; // of those squares that hold one
const PUD_COVER = '0.38'; // how much of the ground the water's sky covers (the rest shows through)
const PUD_TINT = 'vec3(0.72, 0.86, 1.2)'; // the sky in a puddle, tinted blue
const WEATHER_VERT = /* glsl */ `
  {
    vec4 _wp = vec4(transformed, 1.0);
    #ifdef USE_BATCHING
      _wp = batchingMatrix * _wp;
    #endif
    #ifdef USE_INSTANCING
      _wp = instanceMatrix * _wp;
    #endif
    vWxP = (modelMatrix * _wp).xyz;
    vWxN = normalize((vec4(transformedNormal, 0.0) * viewMatrix).xyz);
  }
`;
const weatherFrag = (road) => /* glsl */ `
  {
    vec3 _wn = normalize(vWxN);
    float _up = _wn.y;
    float _amt = uWeather + uDecay; // (uDecay: per material, for what's further gone)
    // two scales of the painted patches multiplied, so the tiling never shows; grain only shades inside
    vec4 _m1 = texture2D(uWeatherTex, vWxP.xz * 0.035);
    vec4 _m2 = texture2D(uWeatherTex, vWxP.zx * 0.083 + 0.37);
    float _cov = _m1.r * (0.55 + 0.6 * _m2.r) + (_m2.b - 0.5) * 0.14; // grain roughens the brushed edge
    ${road ? 'float _edge = min(vRoad.x, vRoad.y * uLaneW - vRoad.x); _cov *= mix(0.5, 1.15, 1.0 - smoothstep(0.4, 2.2, _edge));' : ''}
    float _t0 = 0.95 - 0.5 * _amt;
    float _top = smoothstep(0.35, 0.8, _up) * smoothstep(_t0, _t0 + 0.06, _cov);
    // walls: moss creeping up from the foot and down from ledges, dark drips running down
    float _wu = abs(_wn.x) > abs(_wn.z) ? vWxP.z : vWxP.x;
    vec4 _m3 = texture2D(uWeatherTex, vec2(_wu * 0.06, vWxP.y * 0.025));
    vec4 _m4 = texture2D(uWeatherTex, vec2(_wu * 0.05, vWxP.y * 0.04) + 0.61);
    float _side = 1.0 - smoothstep(0.35, 0.65, abs(_up));
    float _drip = _side * smoothstep(0.35, 0.75, _m3.g);
    float _wcov = _m4.r * (0.55 + 0.6 * _m3.r) + (_m4.b - 0.5) * 0.14;
    float _wall = _side * smoothstep(_t0 + 0.1, _t0 + 0.16, _wcov);
    vec3 _moss = mix(uMossDk, uMossLit, smoothstep(0.2, 0.9, _m2.r * 0.6 + _m1.g * 0.5)) * (0.88 + 0.22 * _m2.b);
    diffuseColor.rgb *= mix(vec3(1.0), uGrime, _drip * 0.6 * _amt);
    diffuseColor.rgb = mix(diffuseColor.rgb, _moss, clamp(max(_top, _wall), 0.0, 1.0));
    // cloud shadows drifting over everything on the wind (big soft patches of the same brush mask)
    float _cl = texture2D(uWeatherTex, vWxP.xz * 0.0045 + uCloudOff).r;
    diffuseColor.rgb *= 1.0 - 0.38 * uCloud * smoothstep(0.25, 0.55, _cl);
    // rain: soaked surfaces go dark, flat ground most; puddles gather in the patches the moss leaves
    // bare (and along the kerbs) and show the sky, broken by pixel rings where the drops land
    if (uWet > 0.001) {
      float _flat = smoothstep(0.7, 0.95, _up);
      diffuseColor.rgb *= 1.0 - uWet * (0.12 + 0.22 * _flat);
      // puddles: one oval pool in some of the 7 m cells, tilted at random, its edge ragged; they grow as the rain soaks in (PUD_* below)
      vec2 _pc = vWxP.xz / ${PUD_CELL.toFixed(1)}; vec2 _pi = floor(_pc);
      float _ha = fract(sin(dot(_pi, vec2(127.1, 311.7))) * 43758.5453);
      float _hb = fract(sin(dot(_pi, vec2(269.5, 183.3))) * 43758.5453);
      float _hc = fract(sin(dot(_pi, vec2(419.2, 371.9))) * 43758.5453);
      vec2 _po = (_pc - _pi - 0.5 - (vec2(_ha, _hb) - 0.5) * 0.34) * ${PUD_CELL.toFixed(1)};
      float _an = _hc * 6.2832;
      vec2 _ro = vec2(cos(_an) * _po.x + sin(_an) * _po.y, cos(_an) * _po.y - sin(_an) * _po.x);
      float _ra = mix(0.9, 2.2, _hb);
      float _rb = _ra * mix(0.45, 0.9, _ha);
      float _pm = 1.0 - length(_ro / vec2(_ra, _rb))
        + (texture2D(uWeatherTex, vWxP.zx * 0.22).r - 0.5) * 0.34 + (texture2D(uWeatherTex, vWxP.zx * 0.7 + 0.3).g - 0.5) * 0.14; // ragged a little at the rim
      _pm -= 2.0 * step(${PUD_SHARE.toFixed(2)}, fract(_ha * 7.13 + _hb * 3.71));
      // hard edges, no blending, like a PS1 texture; a dark wet rim around each puddle
      float _lvl = 0.8 - 0.8 * uWet;
      float _dry = _flat * (1.0 - _top);
      float _pud = _dry * step(_lvl, _pm);
      diffuseColor.rgb *= 1.0 - 0.35 * _dry * (step(_lvl - 0.1, _pm) - _pud);
      vec2 _rc = floor(vWxP.xz * 8.0) / 8.0; // ripples drawn in 12 cm pixels
      vec2 _cell = floor(_rc * 0.9);
      float _h1 = fract(sin(dot(_cell, vec2(12.9898, 78.233))) * 43758.5453);
      float _ph = fract(uTime * 1.3 + _h1);
      float _rr = length(_rc * 0.9 - _cell - 0.5 - (_h1 - 0.5) * 0.3);
      float _rip = step(abs(_rr - _ph * 0.45), 0.06) * (1.0 - _ph) * step(_h1, uRain * 0.9);
      // the sky they show isn't lit by the sun, so it goes in as glow: puddles read in any light
      // (part see-through: the road, its lines and the moss still show under the water)
      diffuseColor.rgb = mix(diffuseColor.rgb, uSkyCol * ${PUD_TINT} * 0.5, _pud * ${PUD_COVER});
      totalEmissiveRadiance += _pud * (uSkyCol * ${PUD_TINT} * 0.55 * ${PUD_COVER} + vec3(0.02, 0.03, 0.05)) * (1.0 + 0.7 * _rip);
    }
  }
`;

const CUT_GLSL = /* glsl */ `
  if (uCutOn > 0.5) {
    vec2 _d = gl_FragCoord.xy - uCutPx;
    vec2 _ax = uCutAhead - uCutPx;
    float _len = max(length(_ax), 1.0);
    vec2 _u = _ax / _len;
    float _t = clamp(dot(_d, _u) / _len, 0.0, 1.0);
    float _cr = length(_d - _u * _t * _len); // distance from the cone's axis
    float _r = mix(uCutR, uCutR2, _t);
    // depth limit along the cone: 1/depth runs linearly across the screen on the road plane
    float _lim = 1.0 / mix(1.0 / uCutDepth, 1.0 / uCutDepth2, _t) - 2.5;
    if (_cr < _r && vViewPosition.z < _lim) {
      // soft: thinned by an ordered PS1 dither, all but open in the middle, fading out to its rim
      float _edge = mix(0.06, 1.0, smoothstep(_r * 0.25, _r, _cr));
      vec2 _q = mod(floor(gl_FragCoord.xy), 4.0), _lo = mod(_q, 2.0), _hi = floor(_q / 2.0);
      float _bay = (mod(_lo.x * 2.0 + _lo.y * 3.0, 4.0) * 4.0 + mod(_hi.x * 2.0 + _hi.y * 3.0, 4.0) + 0.5) / 16.0; // 4x4 Bayer
      if (_bay > _edge) discard;
    }
  }
`;

// Flood water: flat murky colour with long pale brush streaks, like the water in REF 2Dbackground.png.
const WATER_PARS = /* glsl */ `
  varying vec3 vWPos; varying float vShore;
  float _h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float _vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(_h(i), _h(i + vec2(1.0, 0.0)), f.x), mix(_h(i + vec2(0.0, 1.0)), _h(i + vec2(1.0, 1.0)), f.x), f.y);
  }
`;
// PSX water (psx.js, after Soundy777's PSX Water Shader): two scrolling layers in snapped texels, the
// REF water colour shaded by a blotchy texture with a caustic net on top, stepped foam round the
// pillars and sunk wrecks standing in it, all in a few colour bands. Without PSX, the old streaks.
const WATER_PSX_PARS = /* glsl */ `
  #define FOAM_MAX ${FOAM_MAX}
  uniform sampler2D uWaterTex; uniform sampler2D uCausticTex;
  uniform vec2 uWTiling; uniform vec2 uWScroll; uniform vec2 uWScroll2; uniform float uWInt;
  uniform vec3 uCausticCol; uniform float uWPix; uniform float uWBands;
  uniform vec3 uFoamCol; uniform float uFoamDist; uniform float uFoamSteps; uniform vec3 uFoam[FOAM_MAX];
  uniform float uPsxWater;
`;
const WATER_COLOR = /* glsl */ `
  #include <color_fragment>
  if (uPsxWater > 0.5) {
    vec2 _w = vWPos.xz;
    vec2 _uA = _w / uWTiling + uWScroll * uTime;
    vec2 _uB = _w / uWTiling * 1.3 + uWScroll2 * uTime;
    _uA = floor(_uA * uWPix) / uWPix;
    _uB = floor(_uB * uWPix) / uWPix;
    // the bands step the shading, not the colour: dark water banded in raw colour jumps a third of its value
    float _sh = texture2D(uWaterTex, _uA).r * 1.22 * uWInt;
    _sh = floor(_sh * uWBands + 0.5) / uWBands;
    vec3 _c = diffuseColor.rgb * _sh + texture2D(uCausticTex, _uB).rgb * uCausticCol * 0.22;
    float _f = 0.0;
    for (int i = 0; i < FOAM_MAX; i++) {
      vec3 _fp = uFoam[i];
      if (_fp.z < 0.0) continue;
      _f = max(_f, 1.0 - clamp((length(_w - _fp.xy) - _fp.z) / uFoamDist, 0.0, 1.0));
    }
    // surf where the flood runs out onto the ground: broken bands rolling in, thickest at the waterline
    float _surf = vShore * 1.4 - _vn(floor(_w * 1.2) / 1.2 * 0.35 + vec2(uTime * 0.5, uTime * 0.2)) * 0.9 - 0.15 * sin(dot(_w, vec2(0.3, 0.2)) - uTime * 2.2);
    _f = max(_f, clamp(_surf, 0.0, 1.0));
    _f = ceil(_f * uFoamSteps - 0.001) / uFoamSteps;
    diffuseColor.rgb = mix(_c, uFoamCol, _f * 0.85);
  } else {
    vec2 _wp = vWPos.xz + vec2(uTime * 0.6, 0.0);
    float _st = _vn(vec2(_wp.x * 0.03, _wp.y * 0.5)) * 0.65 + _vn(vec2(_wp.x * 0.12, _wp.y * 1.7)) * 0.35;
    float _streak = smoothstep(0.6, 0.78, _st);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.58, 0.7, 0.76), _streak * 0.75);
    float _surf = clamp(vShore * 1.4 - _vn(vWPos.xz * 0.35 + uTime * 0.4) * 0.9, 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.88), _surf * 0.8);
  }
`;
// PS1 traits on every toon material (psx.js): vertices snap to the low-res pixel grid, and textures
// are mapped affinely (interpolated in screen space, so they swim and warp on big polygons)
const PSX_VERT_PARS = /* glsl */ `
  uniform vec2 uSnapRes; uniform float uSnapOn; uniform float uAffine;
  #ifdef USE_MAP
    varying vec3 vAffine;
  #endif
`;
const PSX_VERT = /* glsl */ `
  #ifdef USE_MAP
    vAffine = vec3(vMapUv * gl_Position.w, gl_Position.w);
  #endif
  if (uSnapOn > 0.5) {
    vec4 _sp = gl_Position;
    _sp.xyz /= _sp.w;
    _sp.xy = floor(_sp.xy * uSnapRes) / uSnapRes;
    _sp.xyz *= _sp.w;
    gl_Position = _sp;
  }
`;
const PSX_FRAG_PARS = /* glsl */ `
  uniform float uAffine;
  #ifdef USE_MAP
    varying vec3 vAffine;
  #endif
`;
const PSX_MAP = /* glsl */ `
  #ifdef USE_MAP
    vec4 sampledDiffuseColor = texture2D( map, mix( vMapUv, vAffine.xy / vAffine.z, uAffine ) );
    diffuseColor *= sampledDiffuseColor;
  #endif
`;

const FOLIAGE_GLSL = /* glsl */ `
  outgoingLight = mix(uFoliageDark, uFoliageLit * (0.55 + 0.45 * uLightTint), _t);
`;

const TOON_GLSL = /* glsl */ `
  float _albedoL = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.02);
  float _litL = dot(outgoingLight - totalEmissiveRadiance, vec3(0.299, 0.587, 0.114)) / _albedoL;
  float _t = smoothstep(uRampLo, uRampHi, _litL);
  _t = floor(_t * uPosterize + 0.5) / uPosterize;
  outgoingLight = diffuseColor.rgb * mix(uShadowTint, uLightTint, _t) + totalEmissiveRadiance;
  // the boost flame lights what's near it in its own colour (the ramp above only keeps brightness)
  vec3 _bd = uBoostPos + vViewPosition;
  float _br = length(_bd);
  float _ba = 1.0 - smoothstep(0.0, uBoostR, _br);
  outgoingLight += diffuseColor.rgb * uBoostCol * (_ba * _ba * (0.35 + 0.65 * max(dot(normal, _bd / max(_br, 1e-3)), 0.0)));
  // the headlight: a cone with a soft edge and a hot centre, falling off with distance like a real lamp
  vec3 _hd = uHeadPos + vViewPosition;
  float _hr = length(_hd);
  vec3 _hl = _hd / max(_hr, 1e-3);
  float _hcos = dot(-_hl, uHeadDir);
  float _hc = smoothstep(uHeadCone.x, uHeadCone.y, _hcos) * (0.55 + 0.45 * smoothstep(uHeadCone.y, 1.0, _hcos));
  // a low beam: hardly any light thrown above level, so it lands on the road, not the sky or a roof
  _hc *= 1.0 - 0.85 * smoothstep(-0.02, 0.1, dot(-_hl, uHeadUp));
  float _hf = (1.0 - smoothstep(uHeadRange * 0.5, uHeadRange, _hr)) / (1.0 + _hr * _hr * 0.006);
  // (wrapped: the road is lit at a grazing angle, and still has to read as lit)
  float _hi = _hc * _hf * (0.45 + 0.55 * max(dot(normal, _hl), 0.0));
  if (uHeadBands > 0.5) _hi = floor(_hi * uHeadBands + 0.5) / uHeadBands;
  outgoingLight += diffuseColor.rgb * uHeadCol * _hi;
`;

/**
 * Road shader: maps the straightened REF road strip (2 lanes: edge | lane | dashes | lane | edge)
 * onto any lane count. aRoad = (meters from left edge, lane count, meters along road).
 */
const ROAD_VERT_PARS = /* glsl */ `
  attribute vec3 aRoad;
  varying vec3 vRoad;
`;
const ROAD_FRAG_PARS = /* glsl */ `
  varying vec3 vRoad;
  uniform float uLaneW;
  uniform float uRoadLen;
  float roadU(float x, float lanes) {
    if (lanes < 1.5) {
      // single lane (ramps, narrow chutes): edge | lane | edge, no center dashes
      float g = clamp(x / max(lanes * uLaneW, 0.01), 0.0, 1.0);
      return g < 0.5 ? mix(0.0, 0.45, g * 2.0) : mix(0.45, 0.0, (g - 0.5) * 2.0);
    }
    float fl = floor(lanes);
    float partial = lanes - fl;
    float lastIdx = partial > 0.01 ? fl : fl - 1.0;
    float li = floor(x / uLaneW);
    li = min(li, lastIdx);
    float lw = (li == fl) ? partial * uLaneW : uLaneW;
    float f = clamp((x - li * uLaneW) / max(lw, 0.01), 0.0, 1.0);
    if (li < 0.5) return mix(0.0, 0.515, f);
    if (li > lastIdx - 0.5) return mix(0.515, 1.0, f);
    return f < 0.5 ? mix(0.515, 0.86, f * 2.0) : mix(0.86, 0.515, (f - 0.5) * 2.0);
  }
`;
const ROAD_MAP = /* glsl */ `
  #ifdef USE_MAP
    vec2 _ruv = vec2(roadU(vRoad.x, vRoad.y), vRoad.z / uRoadLen);
    vec4 sampledDiffuseColor = texture2D( map, _ruv );
    diffuseColor *= sampledDiffuseColor;
  #endif
`;

/** Every material made for the game's lifetime (toon and glow), for warming shaders up (main.js). */
export const MATERIALS = new Set();

// still: no PS1 vertex snap or affine warp. For the tall buildings, whose walls are single big
// panels: the warp swam across them as the camera moved
/**
 * three's fog, plus a haze with distance. The fog's colour slides to the sky's as it thickens, and
 * past uHazeNear everything fades to the sky whatever the fog, reaching it at uHazeFar: whatever is
 * built at the far end of the world appears out of the sky.
 */
const HAZE_GLSL = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  float _hz = smoothstep(uHazeNear, uHazeFar, vFogDepth);
  // (three encodes fogColor for the screen itself; the haze has to be, or without the PS1 look it glows)
  vec3 _fc = mix(fogColor, linearToOutputTexel(vec4(uHazeCol, 1.0)).rgb, max(_hz, smoothstep(0.55, 1.0, fogFactor)));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, _fc, max(fogFactor, _hz));
#endif
`;

export function toonify(mat, { road = false, foliage = false, water = false, weather = true, still = false, decay = 0 } = {}) {
  if (mat.userData.toon) return mat;
  mat.userData.toon = true;
  MATERIALS.add(mat);
  psxMaterialTextures(mat);
  const wx = weather && !foliage && !water && (mat.isMeshLambertMaterial || mat.isMeshStandardMaterial || mat.isMeshPhongMaterial);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    Object.assign(shader.uniforms, toonUniforms, psxUniforms, { uDecay: { value: decay } });
    const cut = !!mat.userData.cutout;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uShadowTint; uniform vec3 uLightTint; uniform float uRampLo; uniform float uRampHi; uniform float uPosterize; uniform vec3 uFoliageDark; uniform vec3 uFoliageLit;
        uniform float uCutOn; uniform vec2 uCutPx; uniform float uCutR; uniform float uCutDepth; uniform float uTime;
        uniform vec2 uCutAhead; uniform float uCutR2; uniform float uCutDepth2;
        uniform vec3 uBoostPos; uniform vec3 uBoostCol; uniform float uBoostR;
        uniform vec3 uHeadPos; uniform vec3 uHeadDir; uniform vec3 uHeadUp; uniform vec3 uHeadCol; uniform vec2 uHeadCone; uniform float uHeadRange; uniform float uHeadBands;
        uniform vec3 uHazeCol; uniform float uHazeNear; uniform float uHazeFar;`
      )
      .replace('#include <fog_fragment>', HAZE_GLSL)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${cut ? CUT_GLSL : ''}`)
      .replace(
        'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        `vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
        ${TOON_GLSL}${foliage ? FOLIAGE_GLSL : ''}`
      );
    if (wx) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWxP; varying vec3 vWxN;')
        .replace('#include <project_vertex>', `#include <project_vertex>\n${WEATHER_VERT}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        varying vec3 vWxP; varying vec3 vWxN;
        uniform sampler2D uWeatherTex; uniform float uWeather; uniform float uDecay; uniform vec3 uMossLit; uniform vec3 uMossDk; uniform vec3 uGrime;
        uniform float uWet; uniform float uRain; uniform float uCloud; uniform vec2 uCloudOff; uniform vec3 uSkyCol;`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${weatherFrag(road)}`);
    }
    if (foliage) {
      // plants lean and shiver in the wind, more toward their tops
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind; uniform vec2 uWindDir;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 _o = modelMatrix[3].xyz;
          #ifdef USE_INSTANCING
            _o += instanceMatrix[3].xyz;
          #endif
          float _sw = sin(uTime * 1.6 + _o.x * 0.21 + _o.z * 0.17) * 0.6 + sin(uTime * 3.7 + _o.z * 0.43) * 0.4;
          transformed.xz += uWindDir * (0.55 + 0.45 * _sw) * uWind * max(position.y, 0.0) * 0.05;
        }`);
    }
    if (water) {
      // the surface heaves on the shared wave (psx.js), so anything floating can ride the same swell
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nattribute float aShore; varying float vShore;\nuniform float uTime; uniform float uWaveSpeed; uniform float uWaveStrength; uniform float uWaveLength; uniform float uPsxWater;\n${WAVE_GLSL}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec3 _ww = (modelMatrix * vec4(transformed, 1.0)).xyz; transformed.y += psxWave(_ww.xz, uTime) * uPsxWater; }`)
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vShore = aShore;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${WATER_PARS}${WATER_PSX_PARS}`)
        .replace('#include <color_fragment>', WATER_COLOR);
    }
    if (road) {
      shader.uniforms.uLaneW = { value: 3.6 };
      shader.uniforms.uRoadLen = { value: 30.0 };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${ROAD_VERT_PARS}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n vRoad = aRoad;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${ROAD_FRAG_PARS}`)
        .replace('#include <map_fragment>', ROAD_MAP);
    }
    // last, so it sees the final gl_Position (the road keeps its own lane mapping, unwarped)
    if (!still && shader.vertexShader.includes('#include <fog_vertex>')) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${PSX_VERT_PARS}`)
        .replace('#include <fog_vertex>', `#include <fog_vertex>\n${PSX_VERT}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${PSX_FRAG_PARS}`)
        .replace('#include <map_fragment>', PSX_MAP);
    }
  };
  mat.customProgramCacheKey = () =>
    ['toon', road && 'road', foliage && 'foliage', water && 'water', wx && 'wx', mat.userData.cutout && 'cut', still && 'still'].filter(Boolean).join('-');
  mat.needsUpdate = true;
  return mat;
}

/** Let the courier show through this material where it blocks the camera's view of the bike. */
export function enableCutout(mat) {
  if (mat.userData.cutout) return mat;
  mat.userData.cutout = true;
  mat.needsUpdate = true;
  return mat;
}

/** Make a REF-style material (Lambert + toon ramp). */
export function toonMaterial(params = {}, opts = {}) {
  return toonify(new THREE.MeshLambertMaterial(params), opts);
}

/** Convert every material in a loaded glTF scene to the toon Lambert look. */
export function toonifyScene(root, { shadows = true, weather = true } = {}) {
  const cache = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = shadows;
    o.receiveShadow = shadows;
    const conv = (m) => {
      if (cache.has(m)) return cache.get(m);
      const nm = new THREE.MeshLambertMaterial({
        name: m.name,
        map: m.map || null,
        color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1),
        transparent: false,
        alphaTest: m.alphaTest || (m.map && m.transparent ? 0.5 : 0),
        side: m.side,
      });
      if (m.userData && (m.userData.alphaTest || m.alphaTest)) nm.alphaTest = 0.5;
      if (nm.alphaTest > 0) nm.side = THREE.DoubleSide;
      if (m.map) m.map.anisotropy = 4;
      const foliage = nm.alphaTest > 0 && /palm|moss|fern|leaf|plant/i.test(m.name || '');
      toonify(nm, { foliage, weather });
      cache.set(m, nm);
      return nm;
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
  return root;
}

// ---- lights: soft additive glows (bike lamps, drone nav lights) and the headlight's pool on the road ----
let _glowTex = null, _beamTex = null, _flareTex = null, _shaftTex = null;

/** A four-point star with a soft core, for a lamp seen head-on (PS1 lens flare). */
export function flareTexture() {
  if (_flareTex) return _flareTex;
  const N = 128, c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d'), img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1, r = Math.hypot(dx, dy);
    const core = Math.max(0, 1 - r * 2.6) ** 2;
    const streak = Math.max(0, 1 - Math.abs(dy) * 30) * Math.max(0, 1 - Math.abs(dx)) ** 2 + Math.max(0, 1 - Math.abs(dx) * 30) * Math.max(0, 1 - Math.abs(dy)) ** 2 * 0.6;
    const i = (y * N + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    img.data[i + 3] = Math.round(Math.min(1, core + streak) * 255);
  }
  g.putImageData(img, 0, 0);
  _flareTex = new THREE.CanvasTexture(c);
  _flareTex.colorSpace = THREE.SRGBColorSpace;
  return _flareTex;
}

/** The light shaft's fade: bright at the lamp (v = 1), gone at the far end (v = 0). */
export function shaftTexture() {
  if (_shaftTex) return _shaftTex;
  const W = 32, H = 64, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = 1 - y / (H - 1);
    const i = (y * W + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    img.data[i + 3] = Math.round(v ** 2.2 * 255);
  }
  g.putImageData(img, 0, 0);
  _shaftTex = new THREE.CanvasTexture(c);
  _shaftTex.colorSpace = THREE.SRGBColorSpace;
  return _shaftTex;
}
export function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.22, 'rgba(255,255,255,0.8)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.22)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}

/** Additive glow that faces the camera and shows through fog, like a lamp in haze. */
export function glowMaterial(color, opacity = 1) {
  const m = new THREE.SpriteMaterial({ map: glowTexture(), color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
  if (!glowMaterial.warm) MATERIALS.add((glowMaterial.warm = m)); // one stands in for them all
  return m;
}
export function glowSprite(material, size) {
  const s = new THREE.Sprite(material);
  s.scale.setScalar(size);
  s.renderOrder = 4;
  return s;
}

/** Headlight pool: narrow and bright at the top row (nearest the bike), widening and fading away. */
export function beamTexture() {
  if (_beamTex) return _beamTex;
  const W = 64, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const hw = (0.16 + 0.84 * Math.sqrt(t)) * (W / 2);
    const fall = Math.pow(1 - t, 1.4) * Math.min(1, t * 9);
    for (let x = 0; x < W; x++) {
      const e = Math.abs(x + 0.5 - W / 2) / hw;
      const a = fall * Math.max(0, 1 - e * e);
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  _beamTex = new THREE.CanvasTexture(c);
  _beamTex.colorSpace = THREE.SRGBColorSpace;
  return _beamTex;
}
