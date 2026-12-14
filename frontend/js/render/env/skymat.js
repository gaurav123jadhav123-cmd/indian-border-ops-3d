// The sky as one shader: a gradient from the deep blue overhead to a pale haze at the horizon, the sun with its glow, thin high
// cloud and a few cumulus drifting slowly. The same shader draws the dome you see (display colours, no tone mapping: its horizon
// ends in exactly the fog colour) and, in "environment" mode, the plain light-giving sky that the reflection map is made from.
import * as THREE from 'three';
import { SUN_DIR, SUN_COLOR, SKY_ZENITH, SKY_MID, SKY_HORIZON, SKY_GROUND } from './sun.js';
import { cloudNoiseTexture } from './skytex.js';

const VERTEX = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position; // the dome is centred on the camera: its own coordinates are the direction
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const FRAGMENT = /* glsl */`
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform sampler2D uNoise;
uniform float uTime;
uniform float uClouds; // 0 none, 1 cumulus, 2 cumulus and cirrus
uniform float uSun;    // 1 draws the sun and its glow
uniform float uBelow;  // 1: below the horizon is ground (the environment map); 0: it stays haze (the screen)
uniform float uGain;   // overall brightness (the environment map is brighter than the picture: it is light, not colour)
varying vec3 vDir;

float hash12( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}

void main() {
  vec3 d = normalize( vDir );
  float up = d.y;
  float t = max( up, 0.0 );
  vec3 col = mix( uHorizon, uMid, smoothstep( 0.0, 0.34, t ) );
  col = mix( col, uZenith, smoothstep( 0.22, 0.98, t ) );
  col = mix( col, uGround, uBelow * smoothstep( 0.0, 0.3, -up ) );

  float sd = max( dot( d, uSunDir ), 0.0 );
  if ( uSun > 0.5 ) {
    col += uSunColor * ( 0.14 * pow( sd, 4.0 ) + 0.42 * pow( sd, 36.0 ) );
    col = mix( col, uSunColor * 1.5, smoothstep( 0.99965, 0.99988, sd ) );
  }

  if ( uClouds > 0.5 && up > 0.0 ) {
    vec2 q = d.xz / ( up + 0.10 );           // a flat layer overhead: cells shrink toward the horizon
    vec2 wind = vec2( 0.0042, 0.0016 ) * uTime;
    vec2 p = q * 0.075 + wind;
    vec4 n = texture2D( uNoise, p );
    float base = n.r * 0.72 + n.g * 0.28;
    float dens = smoothstep( 0.60, 0.80, base );
    // the side facing the sun is lit, the side away from it is in the cloud's own shadow
    vec4 ns = texture2D( uNoise, p + uSunDir.xz * 0.018 );
    float lit = clamp( 0.55 + ( base - ( ns.r * 0.72 + ns.g * 0.28 ) ) * 5.0, 0.0, 1.0 );
    vec3 cloud = mix( vec3( 0.50, 0.60, 0.74 ), vec3( 1.0, 0.985, 0.955 ), lit );
    float fade = smoothstep( 0.012, 0.22, up ); // far clouds thin out and take on the haze
    cloud = mix( uHorizon, cloud, 0.45 + 0.55 * fade );
    col = mix( col, cloud, dens * fade * 0.93 );
    if ( uClouds > 1.5 ) {
      // thin high cloud: soft, broken streaks (the noise is bent by a second sample so they are never ruler-straight)
      vec2 w = vec2( q.x * 0.011, q.y * 0.07 ) + wind * 0.3;
      float bend = texture2D( uNoise, w * 2.3 ).g - 0.5;
      float ci = texture2D( uNoise, w + vec2( 0.0, bend * 0.18 ) ).b;
      col = mix( col, vec3( 1.0 ), smoothstep( 0.55, 1.0, ci ) * 0.20 * smoothstep( 0.10, 0.5, up ) );
    }
  }

  // as light the sky is a little less blue than as a picture (shade should be cool, not violet)
  col = mix( col, vec3( dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.22 * uBelow );
  gl_FragColor = vec4( col * uGain, 1.0 );
  #include <colorspace_fragment>
  gl_FragColor.rgb += ( hash12( gl_FragCoord.xy ) - 0.5 ) / 255.0; // dither: a smooth gradient must not show bands
}`;

/**
 * The sky material. mode 'screen' = what you look at (clouds per `clouds`, sun, no tone mapping), 'env' = the light source for
 * the reflection map (no sun, no clouds, ground below the horizon, brighter). `tier` 0..2 picks the noise size.
 */
export function createSkyMaterial({ mode = 'screen', clouds = 2, tier = 1 } = {}) {
  const env = mode === 'env';
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uZenith: { value: new THREE.Color(SKY_ZENITH) },
      uMid: { value: new THREE.Color(SKY_MID) },
      uHorizon: { value: new THREE.Color(SKY_HORIZON) },
      uGround: { value: new THREE.Color(SKY_GROUND) },
      uSunColor: { value: new THREE.Color(SUN_COLOR) },
      uSunDir: { value: new THREE.Vector3(...SUN_DIR) },
      uNoise: { value: cloudNoiseTexture(tier) },
      uTime: { value: 0 },
      uClouds: { value: env ? 0 : clouds },
      uSun: { value: env ? 0 : 1 },
      uBelow: { value: env ? 1 : 0 },
      uGain: { value: env ? 0.55 : 1 }
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false
  });
  return mat;
}
