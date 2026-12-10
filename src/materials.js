import * as THREE from 'three';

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
};

const FOLIAGE_GLSL = /* glsl */ `
  outgoingLight = mix(uFoliageDark, uFoliageLit * (0.55 + 0.45 * uLightTint), _t);
`;

const TOON_GLSL = /* glsl */ `
  float _albedoL = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.02);
  float _litL = dot(outgoingLight - totalEmissiveRadiance, vec3(0.299, 0.587, 0.114)) / _albedoL;
  float _t = smoothstep(uRampLo, uRampHi, _litL);
  _t = floor(_t * uPosterize + 0.5) / uPosterize;
  outgoingLight = diffuseColor.rgb * mix(uShadowTint, uLightTint, _t) + totalEmissiveRadiance;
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

export function toonify(mat, { road = false, foliage = false } = {}) {
  if (mat.userData.toon) return mat;
  mat.userData.toon = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    Object.assign(shader.uniforms, toonUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uShadowTint; uniform vec3 uLightTint; uniform float uRampLo; uniform float uRampHi; uniform float uPosterize; uniform vec3 uFoliageDark; uniform vec3 uFoliageLit;`
      )
      .replace(
        'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        `vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
        ${TOON_GLSL}${foliage ? FOLIAGE_GLSL : ''}`
      );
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
  };
  mat.customProgramCacheKey = () => (road ? 'toon-road' : foliage ? 'toon-foliage' : 'toon');
  mat.needsUpdate = true;
  return mat;
}

/** Make a REF-style material (Lambert + toon ramp). */
export function toonMaterial(params = {}, opts = {}) {
  return toonify(new THREE.MeshLambertMaterial(params), opts);
}

/** Convert every material in a loaded glTF scene to the toon Lambert look. */
export function toonifyScene(root, { shadows = true } = {}) {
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
      toonify(nm, { foliage });
      cache.set(m, nm);
      return nm;
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
  return root;
}
