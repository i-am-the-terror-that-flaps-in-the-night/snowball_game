import * as THREE from 'three';
import { FIRE_GLSL } from './fireFx';
import { standIns } from '../render/standIns';

/* Inferno (F) visuals: three nested flame cones with scrolling-fbm shaders: a hot white-yellow additive core, a
 * normal-blended orange-to-red body whose far end breaks up into separate licking tongues (so it keeps its colour
 * over white snow), and a dark soot shell rolling off the far end. A flickering orange point light and a heat-glow
 * disc on the ground. Apex sits at the plow's blade; the cone opens along the plow's forward. The billows, tongues,
 * embers and scorch round it are fx/fireFx.ts (FireFx.coneJet).
 *
 * The point light is a scene child that is visible only while the flame burns. The number of visible point lights
 * is part of every lit material's shader program, so the first flame would recompile every lit material mid-fight;
 * the shader warm-up compiles that light count ahead of time instead (flipLightForWarmup, Game.lightStates). A
 * permanently visible zero-intensity light would avoid the recompile too, but costs one light per pixel all game. */

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** uMode 0: flame (heat uHeat, HDR lift uGain); 1: soot. */
const FRAG = /* glsl */ `
varying vec2 vUv;
uniform float uTime;
uniform float uAlpha;
uniform float uSpeed;
uniform float uHeat;
uniform float uGain;
uniform float uMode;
${FIRE_GLSL}
void main() {
  float a = 1.0 - vUv.y;                       // 0 at the blade, 1 at the far end
  float u = vUv.x * 6.2831853;
  // seamless round the cone (each term depends on cos or sin of the angle only); stretched along the jet: streaks
  vec2 c = vec2(cos(u), sin(u)) * 3.2;
  float s = a * 2.2 - uTime * uSpeed;
  float n = 0.5 * (fFbm(vec2(c.x, s)) + fFbm(vec2(c.y + 7.3, s)));
  float n2 = 0.5 * (fNoise(vec2(c.x * 2.2, a * 6.0 - uTime * uSpeed * 1.7)) + fNoise(vec2(c.y * 2.2 + 3.1, a * 6.0 - uTime * uSpeed * 1.7)));
  float rise = smoothstep(0.0, 0.07, a);
  if (uMode > 0.5) {
    // soot rolling off the far end of the jet
    float s = smoothstep(0.45, 0.95, a + 0.35 * (n - 0.5)) * smoothstep(1.0, 0.8, a + 0.2 * n2);
    vec3 col = mix(vec3(0.03, 0.026, 0.026), vec3(0.14, 0.12, 0.12), n);
    gl_FragColor = vec4(col, s * uAlpha * (0.4 + 0.5 * n));
    #include <colorspace_fragment>
    return;
  }
  // licking tongues: solid near the blade, breaking up into separate flames toward the far end
  float body = n * 1.25 + n2 * 0.6 + 0.2 - a * 1.2;
  float m = smoothstep(0.0, 0.25, body) * rise * (0.6 + 0.4 * n2);
  float h = uHeat * (1.05 - 0.8 * a) * (0.6 + 0.6 * n);
  vec3 col = fireRamp(h) * (uGain + 1.2 * h * h * h);
  gl_FragColor = vec4(col, m * uAlpha);
  #include <colorspace_fragment>
}`;

/** `additive` layers glow; the normal-blended layer keeps the flame's colour readable against white snow. */
function flameMaterial(heat: number, speed: number, additive: boolean, soot = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: { value: 0 },
      uAlpha: { value: 0 },
      uSpeed: { value: speed },
      uHeat: { value: heat },
      uGain: { value: additive ? 0.9 : 1.0 },
      uMode: { value: soot ? 1 : 0 },
    },
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

/** Unit cone: apex at the origin, opening toward +Z, length 1, end radius 1. */
function coneGeometry(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(1, 1, 36, 8, true);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, 0.5);
  return g;
}

export class FlameCone {
  readonly group = new THREE.Group();
  private outer: THREE.Mesh;
  private inner: THREE.Mesh;
  private soot: THREE.Mesh;
  private outerMat = flameMaterial(0.78, 4.5, false);
  private innerMat = flameMaterial(1.0, 6.5, true);
  private sootMat = flameMaterial(0, 2.6, false, true);
  private light = new THREE.PointLight(0xff7a2a, 0, 16, 1.6);
  private glow: THREE.Mesh;
  private glowMat = new THREE.MeshBasicMaterial({ color: 0xff6a1a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  private time = 0;
  private level = 0;
  private static readonly lightLocal = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geo = coneGeometry();
    this.outer = new THREE.Mesh(geo, this.outerMat);
    this.inner = new THREE.Mesh(geo, this.innerMat);
    this.soot = new THREE.Mesh(geo, this.sootMat);
    this.soot.renderOrder = 5;
    this.outer.renderOrder = 6;
    this.inner.renderOrder = 7;
    const glowGeo = new THREE.CircleGeometry(1, 32);
    glowGeo.rotateX(-Math.PI / 2);
    this.glow = new THREE.Mesh(glowGeo, this.glowMat);
    this.group.add(this.soot, this.outer, this.inner);
    this.group.visible = false;
    scene.add(this.group);
    this.light.visible = false;
    scene.add(this.light);
    scene.add(this.glow);
    this.glow.visible = false;
  }

  /** Call every frame. `active` 0..1 (eases the blast in/out); range in meters; half = cone half-angle. */
  update(dt: number, active: boolean, tip: THREE.Vector3, heading: number, range: number, half: number): void {
    this.time += dt;
    this.level += ((active ? 1 : 0) - this.level) * Math.min(1, dt * (active ? 14 : 8));
    const on = this.level > 0.02;
    this.group.visible = on;
    this.glow.visible = on;
    this.light.visible = on;
    if (!on) {
      this.light.intensity = 0;
      return;
    }
    const k = this.level;
    const flick = 0.85 + 0.15 * Math.sin(this.time * 37) * Math.sin(this.time * 23 + 1.3);
    const endR = Math.tan(half) * range;
    this.group.position.set(tip.x, tip.y + 0.9, tip.z);
    this.group.rotation.set(0, heading, 0);
    this.outer.scale.set(endR * (0.85 + 0.15 * k), endR * 0.7 * (0.85 + 0.15 * k), range * k);
    this.inner.scale.set(endR * 0.45, endR * 0.32, range * 0.75 * k);
    this.soot.scale.set(endR * 1.08, endR * 0.85, range * 1.08 * k);
    this.outerMat.uniforms.uTime.value = this.time;
    this.innerMat.uniforms.uTime.value = this.time;
    this.sootMat.uniforms.uTime.value = this.time;
    this.outerMat.uniforms.uAlpha.value = 0.88 * k * flick;
    this.innerMat.uniforms.uAlpha.value = 0.7 * k * flick;
    this.sootMat.uniforms.uAlpha.value = 0.75 * k;
    // Where the light sat as the group's child (0, 0.6, 0.45 range): the group's matrix applied to that point gives
    // the same world position bit for bit (the group is a direct scene child).
    this.group.updateMatrix();
    this.light.position.copy(FlameCone.lightLocal.set(0, 0.6, range * 0.45)).applyMatrix4(this.group.matrix);
    this.light.intensity = 60 * k * flick;
    this.light.distance = range * 2.4;
    // Heat glow on the ground under the cone.
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    this.glow.position.set(tip.x + fx * range * 0.55, tip.y + 0.07, tip.z + fz * range * 0.55);
    this.glow.scale.setScalar(endR * 0.9 + 1);
    this.glowMat.opacity = 0.32 * k * flick;
  }

  hide(): void {
    this.level = 0;
    this.group.visible = false;
    this.glow.visible = false;
    this.light.visible = false;
    this.light.intensity = 0;
  }

  /** Visible off-scene stand-ins of the (hidden) cone layers for the shader warm-up (render/standIns.ts). */
  warmMeshes(): THREE.Object3D[] {
    return standIns([this.group, this.glow]);
  }

  /** Shader warm-up only: show the light as if the flame burned (one more visible point light); returns the undo. */
  flipLightForWarmup(): () => void {
    const was = this.light.visible;
    this.light.visible = true;
    return () => {
      this.light.visible = was;
    };
  }
}
