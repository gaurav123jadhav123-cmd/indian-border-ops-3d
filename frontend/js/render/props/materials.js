// The materials of the cover props. Created per match (and tracked so they are disposed with it) from the cached
// textures in textures.js. Colours live in the textures and in vertex colours, so there are only a handful of materials.
import * as THREE from 'three';
import { bagTextures, burlapTextures, concreteTextures, containerTextures, decalTexture, plankTextures, tierOf } from './textures.js';

/**
 * Painted, rusting corrugated steel with lettering. Vertex attributes: the colour is the paint (or the ink, on lettering), `shade`
 * the baked light, `rib` says whether the vertex belongs to a corrugated sheet, `wear` how weathered this prop is (1 = as the
 * texture) and `decalUv` where to find its lettering in the atlas (-1 = none: this is steel, not lettering).
 * The weather map says where the paint is intact (R = how much of it shows) and where it has worn to bare steel or rust (A, G,
 * B). The corrugation is computed here from the texture coordinate (60 ribs per 6.06 m tile, the same profile as pixels.js):
 * it tilts the normal and darkens the valleys, and fades out when a rib gets thinner than a few pixels, so it never shimmers.
 * Everything else is the standard physical material (fog, lights and shadows work as usual): only the colour step, the
 * roughness and the normal-map step are replaced.
 */
const STEEL_RIB = 0.036; // depth of the corrugation in metres (CONTAINER_TILE.ribDepth)
const STEEL_RIBS = 60; // ribs per tile
const STEEL_TILE = 6.06; // metres per tile

function steelMaterial(map, normalMap, decalMap) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, map, normalMap, normalScale: new THREE.Vector2(1, 1), roughness: 0.6, metalness: 0
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.decalMap = { value: decalMap };
    const swap = (src, from, to) => {
      if (!src.includes(from)) console.warn(`prop steel shader: ${from} not found`);
      return src.replace(from, to);
    };
    shader.vertexShader = swap(shader.vertexShader, '#include <common>', `#include <common>
attribute float shade;
attribute float rib;
attribute float wear;
attribute vec2 decalUv;
varying float vShade;
varying float vRib;
varying float vWear;
varying vec2 vDecalUv;`);
    shader.vertexShader = swap(shader.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvShade = shade;\nvRib = rib;\nvWear = wear;\nvDecalUv = decalUv;');
    shader.fragmentShader = swap(shader.fragmentShader, '#include <common>', `#include <common>
uniform sampler2D decalMap;
varying float vShade;
varying float vRib;
varying float vWear;
varying vec2 vDecalUv;
// corrugation profile along one rib: x = height 0..1 (valley 0 for phase < 0.1 or > 0.9, ridge 1 for 0.35 .. 0.65),
// y = its slope per unit of phase
vec2 ribProfile( float ph ) {
	if ( ph > 0.1 && ph < 0.35 ) { float t = ( ph - 0.1 ) / 0.25; return vec2( t * t * ( 3.0 - 2.0 * t ), 6.0 * t * ( 1.0 - t ) / 0.25 ); }
	if ( ph > 0.65 && ph < 0.9 ) { float t = ( ph - 0.65 ) / 0.25; return vec2( 1.0 - t * t * ( 3.0 - 2.0 * t ), -6.0 * t * ( 1.0 - t ) / 0.25 ); }
	if ( ph >= 0.35 && ph <= 0.65 ) return vec2( 1.0, 0.0 );
	return vec2( 0.0, 0.0 );
}`);
    shader.fragmentShader = swap(shader.fragmentShader, '#include <map_fragment>', `
	vec4 wx = texture2D( map, vMapUv );
	vec4 dk = texture2D( decalMap, max( vDecalUv, 0.0 ) );
	if ( vDecalUv.x >= 0.0 && dk.a < 0.4 ) discard;`);
    shader.fragmentShader = swap(shader.fragmentShader, '#include <color_fragment>', `
	float ribX = vMapUv.x * ${STEEL_RIBS.toFixed(1)};
	float ribPx = 1.0 / max( fwidth( ribX ), 1e-4 );
	float ribFade = vRib * smoothstep( 1.8, 4.5, ribPx );
	float ribH = ribProfile( fract( ribX ) ).x;
	float valleyDark = mix( mix( 1.0, 0.85, vRib ), 1.0 - 0.42 * ( 1.0 - ribH ) * ( 1.0 - ribH ), ribFade );
	float wearT = max( 1.0 - vWear, 0.0 ) * 0.6;
	float wearA = clamp( ( wx.a - wearT ) / ( 1.0 - wearT ) * max( vWear, 1.0 ), 0.0, 1.0 );
	vec3 paintC = vColor.rgb * wx.r * valleyDark;
	vec3 rustC = mix( vec3( 0.112, 0.023, 0.007 ), vec3( 0.292, 0.065, 0.012 ), wx.b );
	vec3 wornC = mix( rustC, vec3( 0.13, 0.135, 0.135 ), wx.g );
	diffuseColor.rgb = mix( paintC, wornC, wearA ) * vShade;`);
    shader.fragmentShader = swap(shader.fragmentShader, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( 0.55, 0.95, wearA );');
    shader.fragmentShader = swap(shader.fragmentShader, '#include <normal_fragment_maps>', `
#ifdef USE_NORMALMAP_TANGENTSPACE
	vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	mapN.xy *= normalScale;
	mapN.x -= ribFade * ${(STEEL_RIB * STEEL_RIBS / STEEL_TILE).toFixed(5)} * ribProfile( fract( ribX ) ).y;
	normal = normalize( tbn * mapN );
#endif`);
  };
  mat.customProgramCacheKey = () => 'prop-steel-v3';
  return mat;
}

/**
 * Returns lazily created materials: { bagFar, bagNear, steel, plank, concrete }. `track(obj)` registers each one for
 * disposal.
 */
export function createMaterials({ quality, track }) {
  const tier = tierOf(quality);
  const made = {};
  const lazy = (name, make) => () => (made[name] ??= track(make()));
  return {
    // sandbag walls from far away: the atlas carries the colour, the creases and the bulges
    bagFar: lazy('bagFar', () => {
      const t = bagTextures(tier);
      return new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(1, 1), vertexColors: true, roughness: 0.97, metalness: 0
      });
    }),
    // individual 3D bags: vertex colours give each bag its cloth colour, the weave texture adds the fabric
    bagNear: lazy('bagNear', () => {
      const t = burlapTextures(tier);
      return new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), vertexColors: true, roughness: 0.97, metalness: 0
      });
    }),
    // painted, rusting corrugated steel (containers; later barriers' steel hardware and vehicles can share it)
    steel: lazy('steel', () => {
      const t = containerTextures(tier);
      return steelMaterial(t.map, t.normal, decalTexture(tier));
    }),
    // cast concrete (barriers; bunkers and towers can share it): vertex colours carry the paint and the baked darkness
    concrete: lazy('concrete', () => {
      const t = concreteTextures(tier);
      return new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(1, 1), vertexColors: true, roughness: 0.96, metalness: 0
      });
    }),
    // the plank floor inside open containers (baked darkness in the vertex colours)
    plank: lazy('plank', () => {
      const t = plankTextures(tier);
      return new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), vertexColors: true, roughness: 0.92, metalness: 0
      });
    })
  };
}
