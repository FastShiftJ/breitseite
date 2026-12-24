import * as THREE from 'three';
import type { Wave } from '../core/waves';

/** Uniforms, die alle eigenen Shader teilen (dieselben Objekt-Referenzen). */
export const G = {
  uTime: { value: 0 },
  uWaveA: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) }, // dx, dz, k, omega
  uWaveB: { value: Array.from({ length: 6 }, () => new THREE.Vector2()) }, // amp, phase
  uSea: { value: 1 },
  uLod: { value: 1 },
  uCam: { value: new THREE.Vector3() },
  uSunDir: { value: new THREE.Vector3(0.3, 0.5, 0.2).normalize() },
  uSunColor: { value: new THREE.Color(1, 0.9, 0.75) },
  uZenith: { value: new THREE.Color(0.1, 0.25, 0.5) },
  uHorizon: { value: new THREE.Color(0.6, 0.7, 0.8) },
  uGlow: { value: new THREE.Color(1, 0.6, 0.3) },
  uFogDensity: { value: 0.0001 },
  uCloud: { value: 0.3 },
  uNight: { value: 0 },
  uWind: { value: new THREE.Vector2() },
};

export function setWaves(w: Wave[]) {
  w.forEach((q, i) => { G.uWaveA.value[i].set(q.dx, q.dz, q.k, q.omega); G.uWaveB.value[i].set(q.amp, q.phase); });
}

/** Nur die Uniforms mit den genannten Namen auswählen. */
export function pick<K extends keyof typeof G>(...k: K[]): Pick<typeof G, K> {
  return Object.fromEntries(k.map((n) => [n, G[n]])) as Pick<typeof G, K>;
}
export const WAVE_UNIFORMS = () => pick('uTime', 'uWaveA', 'uWaveB', 'uSea', 'uLod', 'uCam');
export const SKY_UNIFORMS = () => pick('uSunDir', 'uSunColor', 'uZenith', 'uHorizon', 'uGlow', 'uFogDensity', 'uCloud', 'uNight');

/** Identisch zu core/waves.ts; Gerstner-Versatz nur optisch. */
export const WAVE_GLSL = /* glsl */ `
uniform float uTime; uniform vec4 uWaveA[6]; uniform vec2 uWaveB[6]; uniform float uSea; uniform float uLod; uniform vec3 uCam;
float waveFade(float k, float d, float n){ float L = 6.2832 / k; return 1.0 - smoothstep(L * n, L * n * 2.0, d * uLod); }
vec3 waveOffset(vec2 p, float d){
  vec3 o = vec3(0.0);
  for(int i=0;i<6;i++){ vec4 a=uWaveA[i]; float A=uWaveB[i].x*uSea*waveFade(a.z,d,10.0);
    float ph=a.z*dot(a.xy,p)-a.w*uTime+uWaveB[i].y; o.y+=A*sin(ph); o.xz+=a.xy*A*0.75*cos(ph); }
  return o;
}
float waveY(vec2 p, float d){ float y=0.0;
  for(int i=0;i<6;i++){ vec4 a=uWaveA[i]; y+=uWaveB[i].x*uSea*waveFade(a.z,d,10.0)*sin(a.z*dot(a.xy,p)-a.w*uTime+uWaveB[i].y); }
  return y; }
`;

export const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float v=0.0,a=0.5; for(int i=0;i<4;i++){ v+=a*vnoise(p); p=p*2.03+vec2(17.1,9.2); a*=0.5; } return v; }
`;

/** Himmelsfarbe ohne Wolken: für Kuppel, Wasserspiegelung und Dunst. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir, uSunColor, uZenith, uHorizon, uGlow; uniform float uFogDensity, uCloud, uNight;
vec3 hazeColor(vec3 d){
  float s = max(dot(normalize(vec3(d.x,0.0,d.z)+1e-4), normalize(vec3(uSunDir.x,0.0,uSunDir.z)+1e-4)), 0.0);
  return mix(uHorizon, uGlow, pow(s, 5.0) * 0.55 * (1.0 - uCloud * 0.55));
}
vec3 skyBase(vec3 d){
  float y = max(d.y, 0.0);
  vec3 c = mix(hazeColor(d), uZenith, 1.0 - exp(-y * 4.2));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(s, 8.0) * 0.10 + pow(s, 90.0) * 0.28) * (1.0 - uCloud * 0.7);
  return c;
}
float fogAmount(float dist){ float f = dist * uFogDensity; return 1.0 - exp(-f * f); }
`;

/** Fügt gerichteten Dunst in Standardmaterialien ein, damit Schiffe und Inseln im selben Licht verblassen. */
export function patchFog(shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) {
  Object.assign(shader.uniforms, SKY_UNIFORMS());
  shader.uniforms.uCam = G.uCam;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
    .replace('#include <project_vertex>', `#include <project_vertex>
      vec4 wp4 = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        wp4 = instanceMatrix * wp4;
      #endif
      vWPos = (modelMatrix * wp4).xyz;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; uniform vec3 uCam;\n${SKY_GLSL}`)
    .replace('#include <opaque_fragment>', `#include <opaque_fragment>
      { vec3 fd = vWPos - uCam; float fl = length(fd); gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(fd / fl), fogAmount(fl)); }`);
}
