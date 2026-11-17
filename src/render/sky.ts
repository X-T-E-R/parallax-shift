import * as THREE from 'three';

export interface CelestialSky {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  mistGroup: THREE.Group;
  motes: THREE.Points;
  update: (
    time: number,
    theta: number,
    phi: number,
    orthoBlend: number,
    specMix: number,
    aspect: number,
    tanHalfFov: number,
  ) => void;
}

/**
 * Fullscreen clip-space twilight observatory & celestial astrolabe sky dome (immune to near/far clipping),
 * paired with 3D drifting nebula mist layers and dual-phase starlight motes.
 */
export function createCelestialSky(haloTex: THREE.Texture, cloudTex: THREE.Texture): CelestialSky {
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uTheta: { value: 0 },
      uPhi: { value: 0.955 },
      uOrthoBlend: { value: 0 },
      uSpecMix: { value: 0 },
      uAspect: { value: 16 / 9 },
      uTanHalfFov: { value: Math.tan((26 * Math.PI) / 180) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.9999, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uTheta;
      uniform float uPhi;
      uniform float uOrthoBlend;
      uniform float uSpecMix;
      uniform float uAspect;
      uniform float uTanHalfFov;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise(p);
          p = p * 2.03 + vec2(1.7, -1.2);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 ndc = vUv * 2.0 - 1.0;
        // Reconstruct true 3D spherical view ray with subtle ortho compression feel
        float fovScale = mix(uTanHalfFov, uTanHalfFov * 0.42, uOrthoBlend);
        vec3 camFwd = -vec3(sin(uPhi) * sin(uTheta), cos(uPhi), sin(uPhi) * cos(uTheta));
        vec3 camRight = normalize(vec3(cos(uTheta), 0.0, -sin(uTheta)));
        vec3 camUp = cross(camRight, camFwd);
        vec3 rd = normalize(camFwd + ndc.x * uAspect * fovScale * camRight + ndc.y * fovScale * camUp);

        float az = atan(rd.x, rd.z);
        float el = clamp(vUv.y, 0.0, 1.0);

        // Amber Matter: Twilight Observatory (deep velvet indigo -> plum dusk -> warm rose-amber horizon)
        vec3 ambTop = vec3(0.026, 0.042, 0.105);
        vec3 ambMid = vec3(0.108, 0.078, 0.185);
        vec3 ambHor = vec3(0.455, 0.255, 0.160);
        vec3 ambSea = vec3(0.055, 0.044, 0.098);

        // Cyan Wave: Celestial Star-Sea (midnight abyss -> lapis lazuli -> luminous aquamarine horizon)
        vec3 cyaTop = vec3(0.016, 0.052, 0.112);
        vec3 cyaMid = vec3(0.042, 0.132, 0.222);
        vec3 cyaHor = vec3(0.135, 0.355, 0.455);
        vec3 cyaSea = vec3(0.028, 0.072, 0.132);

        vec3 cTop = mix(ambTop, cyaTop, uSpecMix);
        vec3 cMid = mix(ambMid, cyaMid, uSpecMix);
        vec3 cHor = mix(ambHor, cyaHor, uSpecMix);
        vec3 cSea = mix(ambSea, cyaSea, uSpecMix);

        vec3 sky = mix(cSea, cHor, smoothstep(0.04, 0.36, el));
        sky = mix(sky, cMid, smoothstep(0.32, 0.68, el));
        sky = mix(sky, cTop, smoothstep(0.64, 0.98, el));

        // Drifting dual-layer twilight nebula & cloud sea with true azimuth parallax
        vec2 cloudUv1 = vec2(az * 1.4 + uTime * 0.018, el * 3.2 - uTime * 0.006);
        vec2 cloudUv2 = vec2(az * 2.3 - uTime * 0.012, el * 4.5 + 1.4);
        float n1 = fbm(cloudUv1);
        float n2 = fbm(cloudUv2);
        float cloudBand = smoothstep(0.05, 0.42, el) * (1.0 - smoothstep(0.45, 0.85, el));
        vec3 nebulaTint = mix(vec3(0.86, 0.58, 0.40), vec3(0.36, 0.78, 0.88), uSpecMix);
        sky += nebulaTint * pow(n1, 1.7) * 0.22 * cloudBand;
        sky += mix(vec3(0.42, 0.30, 0.56), vec3(0.18, 0.52, 0.68), uSpecMix) * n2 * 0.10;

        // Pinpoint parallax starfield in upper celestial vault
        vec2 starGrid = vec2(az * 58.0, rd.y * 52.0 + 24.0);
        vec2 starCell = floor(starGrid);
        vec2 starFrac = fract(starGrid) - 0.5;
        float sh = hash21(starCell);
        if (sh > 0.90 && el > 0.28) {
          float d = length(starFrac);
          float twinkle = 0.62 + 0.38 * sin(uTime * 2.2 + sh * 44.0);
          float star = smoothstep(0.085, 0.006, d) * twinkle * smoothstep(0.28, 0.72, el);
          sky += mix(vec3(1.0, 0.88, 0.68), vec3(0.72, 0.96, 1.0), uSpecMix) * star * 0.62;
        }

        // 3D Celestial Armillary Meridian & Ecliptic Rings (genuinely rotate with camera orbit!)
        float eqPlane = abs(rd.y * 0.88 + sin(az + 0.5) * 0.22);
        float mer1 = abs( sin(az * 2.0) );
        float ringGlow = (1.0 - smoothstep(0.0, 0.008, abs(eqPlane - 0.16))) * 0.12
                       + (1.0 - smoothstep(0.0, 0.006, mer1)) * 0.05 * smoothstep(0.15, 0.75, el);

        // Orthographic Blueprint Vernier Reticle when flattened
        vec2 bp = (vUv - 0.5) * vec2(uAspect, 1.0);
        float rScreen = length(bp);
        float orthoRing = (1.0 - smoothstep(0.0, 0.0035, abs(rScreen - 0.44)))
                        + (1.0 - smoothstep(0.0, 0.0035, abs(rScreen - 0.66)));
        float grid = max(
          1.0 - smoothstep(0.0, 0.0025, abs(fract(bp.x * 12.0) - 0.5)),
          1.0 - smoothstep(0.0, 0.0025, abs(fract(bp.y * 12.0) - 0.5))
        );
        vec3 lineCol = mix(vec3(0.92, 0.70, 0.38), vec3(0.42, 0.88, 0.98), uSpecMix);
        sky += lineCol * (ringGlow + (orthoRing * 0.09 + grid * 0.045) * uOrthoBlend);

        // Soft radial atmospheric framing (keeps corners rich twilight, never black!)
        float vig = smoothstep(1.38, 0.25, rScreen);
        sky *= mix(0.84, 1.04, vig);

        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  // Volumetric drifting nebula mist sprites cradling the floating diorama from below
  const mistGroup = new THREE.Group();
  const mistSprites: { sp: THREE.Sprite; baseAngle: number; rad: number; speed: number; baseY: number }[] = [];
  for (let i = 0; i < 14; i++) {
    const smat = new THREE.SpriteMaterial({
      map: cloudTex,
      color: i % 2 === 0 ? '#9c6b56' : '#4a3d6b',
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(smat);
    const baseAngle = (i / 14) * Math.PI * 2;
    const rad = 5.5 + (i % 4) * 2.1;
    const baseY = -3.8 - (i % 3) * 0.9;
    sp.position.set(Math.cos(baseAngle) * rad, baseY, Math.sin(baseAngle) * rad);
    const sc = 5.8 + (i % 3) * 2.2;
    sp.scale.set(sc * 1.5, sc * 0.62, 1);
    mistGroup.add(sp);
    mistSprites.push({ sp, baseAngle, rad, speed: 0.025 + (i % 3) * 0.008, baseY });
  }

  // 140 dual-phase horological starlight motes
  const count = 140;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996;
    const r = 2.2 + ((i * 7) % 13) * 0.85;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = -3.2 + ((i * 11) % 19) * 0.52;
    pos[i * 3 + 2] = Math.sin(a) * r;
    const warm = i % 3 !== 0;
    col[i * 3] = warm ? 1.0 : 0.45;
    col[i * 3 + 1] = warm ? 0.78 : 0.92;
    col[i * 3 + 2] = warm ? 0.42 : 1.0;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const moteMat = new THREE.PointsMaterial({
    size: 0.15,
    map: haloTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const motes = new THREE.Points(geo, moteMat);

  const warmMistA = new THREE.Color('#a87052');
  const warmMistB = new THREE.Color('#4f3f6e');
  const cyanMistA = new THREE.Color('#2c7a94');
  const cyanMistB = new THREE.Color('#1d4b6e');

  return {
    mesh,
    mat,
    mistGroup,
    motes,
    update(time, theta, phi, orthoBlend, specMix, aspect, tanHalfFov) {
      mat.uniforms.uTime.value = time;
      mat.uniforms.uTheta.value = theta;
      mat.uniforms.uPhi.value = phi;
      mat.uniforms.uOrthoBlend.value = orthoBlend;
      mat.uniforms.uSpecMix.value = specMix;
      mat.uniforms.uAspect.value = aspect;
      mat.uniforms.uTanHalfFov.value = tanHalfFov;

      for (let i = 0; i < mistSprites.length; i++) {
        const m = mistSprites[i];
        const a = m.baseAngle + time * m.speed;
        m.sp.position.x = Math.cos(a) * m.rad;
        m.sp.position.z = Math.sin(a) * m.rad;
        m.sp.position.y = m.baseY + Math.sin(time * 0.5 + i) * 0.18;
        const sm = m.sp.material as THREE.SpriteMaterial;
        sm.color.copy(i % 2 === 0 ? warmMistA : warmMistB).lerp(i % 2 === 0 ? cyanMistA : cyanMistB, specMix);
      }

      motes.rotation.y = time * 0.038 + specMix * 0.35;
      motes.position.y = Math.sin(time * 0.6) * 0.12;
    },
  };
}
