import { proceduralBumpNormal } from '@engine/three/proceduralBump';
import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  mx_fractal_noise_float,
  normalize,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

export interface PandaDisposableBag {
  track: <T extends { dispose: () => void }>(item: T) => T;
}

/**
 * Watertight high-poly organic surface lofted along vertical elliptical cross-sections
 * (zero open seams, smooth normals, verified outward winding).
 */
function createOrganicLoft(
  rings: readonly {
    cx: number;
    cy: number;
    cz: number;
    rx: number;
    rz: number;
    bellyBulge?: number;
  }[],
  radialSegs = 40,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const nRings = rings.length;

  for (let i = 0; i < nRings; i++) {
    const r = rings[i];
    if (!r) continue;
    const v = i / (nRings - 1);
    const bulge = r.bellyBulge ?? 0;

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const c = Math.cos(theta);
      const s = Math.sin(theta);

      // Gentle plush belly fullness on the front (+X) side of the panda torso
      const frontBoost = c > 0 ? c * bulge : 0;
      const px = r.cx + c * (r.rx + frontBoost);
      const py = r.cy;
      const pz = r.cz + s * r.rz;

      positions.push(px, py, pz);
      uvs.push(u, v);
    }
  }

  const stride = radialSegs + 1;
  // At theta=0 -> (+rx, y, 0), theta+d -> (+rx, y, +dz):
  // dP/di = +Y, dP/dtheta = +Z -> (b-a) x (d-a) = (+Y) x (+Z) = +X (OUTWARD!)
  for (let i = 0; i < nRings - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const d = i * stride + (j + 1);
      const e = (i + 1) * stride + (j + 1);
      indices.push(a, b, d, d, b, e);
    }
  }

  // Watertight bottom (-Y) & top (+Y) caps
  const first = rings[0];
  const last = rings[nRings - 1];
  if (first && last) {
    const botIdx = positions.length / 3;
    positions.push(first.cx, first.cy - 0.006, first.cz);
    uvs.push(0.5, 0);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(botIdx, j, j + 1);
    }

    const topIdx = positions.length / 3;
    positions.push(last.cx, last.cy + 0.005, last.cz);
    uvs.push(0.5, 1);
    const topStart = (nRings - 1) * stride;
    for (let j = 0; j < radialSegs; j++) {
      indices.push(topIdx, topStart + j + 1, topStart + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight curved furry limb (arm or hind leg) with smooth variable radius and rounded end caps.
 */
function createFurryLimbGeometry(
  pts: readonly THREE.Vector3[],
  radii: readonly number[],
  segs = 22,
  radSegs = 20,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([...pts]);
  const frames = curve.computeFrenetFrames(segs, false);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const pt = new THREE.Vector3();

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, pt);
    const N = frames.normals[i] ?? new THREE.Vector3(0, 1, 0);
    const B = frames.binormals[i] ?? new THREE.Vector3(0, 0, 1);

    const fIdx = t * (radii.length - 1);
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(radii.length - 1, i0 + 1);
    const r0 = radii[i0] ?? 0.04;
    const r1 = radii[i1] ?? r0;
    const rad = r0 + (r1 - r0) * (fIdx - i0);

    for (let j = 0; j <= radSegs; j++) {
      const u = j / radSegs;
      const theta = u * Math.PI * 2;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      // Slight organic plushness so limbs never read as rigid geometric pipes
      const fluff = 1.0 + Math.sin(theta * 3 + t * 5.0) * 0.025;
      const rr = rad * fluff;
      positions.push(
        pt.x + (N.x * c + B.x * s) * rr,
        pt.y + (N.y * c + B.y * s) * rr,
        pt.z + (N.z * c + B.z * s) * rr,
      );
      uvs.push(u, t);
    }
  }

  const stride = radSegs + 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const d = i * stride + (j + 1);
      const e = (i + 1) * stride + (j + 1);
      indices.push(a, d, b, b, d, e);
    }
  }

  // Watertight end caps
  const startPt = curve.getPointAt(0);
  const startTan = curve.getTangentAt(0);
  const startCenter = positions.length / 3;
  positions.push(
    startPt.x - startTan.x * (radii[0] ?? 0.03) * 0.4,
    startPt.y - startTan.y * (radii[0] ?? 0.03) * 0.4,
    startPt.z - startTan.z * (radii[0] ?? 0.03) * 0.4,
  );
  uvs.push(0.5, 0);
  for (let j = 0; j < radSegs; j++) {
    indices.push(startCenter, j, j + 1);
  }

  const endPt = curve.getPointAt(1);
  const endTan = curve.getTangentAt(1);
  const endR = radii[radii.length - 1] ?? 0.03;
  const endCenter = positions.length / 3;
  positions.push(
    endPt.x + endTan.x * endR * 0.45,
    endPt.y + endTan.y * endR * 0.45,
    endPt.z + endTan.z * endR * 0.45,
  );
  uvs.push(0.5, 1);
  const endStart = segs * stride;
  for (let j = 0; j < radSegs; j++) {
    indices.push(endCenter, endStart + j + 1, endStart + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a sculpted open-front layered shingled straw rain cloak tier (`蓑衣`)
 * that wraps poetically around the panda's back and flanks while parting gracefully
 * in front so the panda's cream belly, black chest band, and paws remain clearly visible!
 */
function createOpenFrontStrawCapeTier(
  topR: number,
  botR: number,
  height: number,
  seed: number,
  openFrontHalfAngle = 0.72,
): THREE.BufferGeometry {
  // CylinderGeometry theta = 0 is +Z; +X (panda front) is theta = +PI/2!
  // Start just past +X on starboard side and sweep ~275° around back (-X) to port side
  const thetaStart = Math.PI * 0.5 + openFrontHalfAngle;
  const thetaLength = Math.PI * 2 - openFrontHalfAngle * 2;
  const geom = new THREE.CylinderGeometry(
    topR,
    botR,
    height,
    56,
    14,
    true,
    thetaStart,
    thetaLength,
  );
  const pos = geom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const angle = Math.atan2(z, x);
    const downT = 0.5 - y / height;
    const fringe = Math.sin(angle * 23 + seed) * 0.013 + Math.cos(angle * 37 - seed) * 0.008;
    const flare = 1.0 + downT * 0.14 + fringe * downT * 2.8;
    pos.setXYZ(i, x * flare, y - (downT > 0.82 ? Math.abs(fringe) * 1.25 : 0), z * flare);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Sculpts a lifelike, adorable Giant Panda head with fluffy wide cheeks, gently tapered snout
 * ridge, and soft rounded cranium (never a raw primitive sphere!).
 */
function createSculptedPandaHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.088, 48, 36);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i); // +X = face front
    let y = pos.getY(i); // +Y = crown up
    let z = pos.getZ(i); // ±Z = cheeks

    const nx = x / 0.088;
    const ny = y / 0.088;
    const nz = z / 0.088;

    // 1. Signature adorable wide fluffy panda jowls/cheeks (fuller in lower-side cheeks)
    const cheekMask = Math.exp(-(((ny + 0.22) / 0.52) ** 2)) * Math.abs(nz);
    z *= 1.08 + cheekMask * 0.14;

    // 2. Slightly taller gentle dome on upper forehead, softly flattened face plane
    y *= 0.96;
    if (ny > 0.25) {
      z *= 1.0 - (ny - 0.25) * 0.12;
      x *= 1.0 - (ny - 0.25) * 0.08;
    }

    // 3. Soft rounded muzzle forward swell along lower face centerline
    if (nx > 0.3) {
      const muzzleBell = Math.exp(-(((ny + 0.2) / 0.36) ** 2)) * Math.exp(-((nz / 0.44) ** 2));
      x += muzzleBell * 0.022;
      y -= muzzleBell * 0.004;
    }

    // 4. Subtle brow softness above eyes
    if (nx > 0.45 && ny > 0.12 && ny < 0.55) {
      x += Math.exp(-(((ny - 0.3) / 0.2) ** 2)) * 0.005;
    }

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a Hero-Asset quality sculpted Giant Panda (`大熊猫`) wearing a woven bamboo conical hat
 * (`斗笠`) and layered straw rain cloak (`蓑衣`), seated SOLIDLY on the boat's wooden thwart bench
 * & woven straw cushion with ZERO floating gap, holding the bamboo fishing rod cleanly in its
 * velvety black furry paws!
 */
export function buildGiantPandaAngler(
  materials: {
    strawCloak: THREE.Material;
    bambooHat: THREE.Material;
    darkTrimWood: THREE.Material;
    ropeHemp: THREE.Material;
  },
  rodLowerGripLocal: THREE.Vector3,
  rodUpperGripLocal: THREE.Vector3,
  benchTopOffsetY: number,
  disposables: PandaDisposableBag,
): THREE.Group {
  const panda = new THREE.Group();
  panda.name = 'giant-panda-angler';

  // =========================================================================
  // 1. Procedural Soft Velvety Panda Fur PBR Materials (10× Macro-Zoom Ready!)
  // =========================================================================
  const whiteFurMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.9,
      metalness: 0.0,
    }),
  );
  {
    const wp = positionWorld;
    const lp = positionLocal;
    const nw = normalize(normalWorld);
    const vd = normalize(cameraPosition.sub(wp));
    const rim = pow(float(1.0).sub(clamp(abs(dot(nw, vd)), float(0), float(1))), float(2.1));

    // Fine directional micro-fur tufts (anisotropic stretched noise) for plush tactile fur
    const fineFur = mx_fractal_noise_float(
      vec3(lp.x.mul(54.0), lp.y.mul(36.0), lp.z.mul(54.0)),
      3,
      2.1,
      0.5,
    )
      .mul(0.5)
      .add(0.5);
    const tuftFur = mx_fractal_noise_float(lp.mul(20.0), 2, 2.0, 0.5).mul(0.5).add(0.5);

    const creamCore = vec3(0.85, 0.81, 0.74);
    const warmShadow = vec3(0.64, 0.59, 0.52);
    const velvetyRim = vec3(0.98, 0.92, 0.82);
    const baseFur = mix(warmShadow, creamCore, fineFur.mul(0.55).add(tuftFur.mul(0.45)));
    whiteFurMat.colorNode = mix(baseFur, velvetyRim, rim.mul(0.48));
    whiteFurMat.roughnessNode = mix(float(0.95), float(0.76), fineFur.mul(0.6).add(rim.mul(0.4)));
    whiteFurMat.normalNode = proceduralBumpNormal(fineFur.mul(0.72).add(tuftFur.mul(0.28)), 0.0072);
  }

  const blackFurMat = disposables.track(
    new THREE.MeshStandardNodeMaterial({
      roughness: 0.92,
      metalness: 0.0,
    }),
  );
  {
    const wp = positionWorld;
    const lp = positionLocal;
    const nw = normalize(normalWorld);
    const vd = normalize(cameraPosition.sub(wp));
    const rim = pow(float(1.0).sub(clamp(abs(dot(nw, vd)), float(0), float(1))), float(2.5));

    const fineFur = mx_fractal_noise_float(
      vec3(lp.x.mul(58.0), lp.y.mul(38.0), lp.z.mul(58.0)),
      3,
      2.1,
      0.5,
    )
      .mul(0.5)
      .add(0.5);
    const tuftFur = mx_fractal_noise_float(lp.mul(22.0), 2, 2.0, 0.5).mul(0.5).add(0.5);

    // Rich deep velvety jet-charcoal black with subtle silhouette rim sheen (holds deep contrast under bow lantern!)
    const deepJet = vec3(0.011, 0.012, 0.016);
    const charcoalPlush = vec3(0.028, 0.03, 0.038);
    const rimSheen = vec3(0.078, 0.078, 0.09);
    const baseBlack = mix(deepJet, charcoalPlush, fineFur.mul(0.6).add(tuftFur.mul(0.4)));
    blackFurMat.colorNode = mix(baseBlack, rimSheen, rim.mul(0.36));
    blackFurMat.roughnessNode = mix(float(0.94), float(0.74), fineFur.mul(0.55).add(rim.mul(0.45)));
    blackFurMat.normalNode = proceduralBumpNormal(fineFur.mul(0.72).add(tuftFur.mul(0.28)), 0.0072);
  }

  // Glossy dark eyes + warm lantern catchlight glint + soft leathery nose & paw pads
  const eyeGlossMat = disposables.track(
    new THREE.MeshPhysicalMaterial({
      color: '#040507',
      roughness: 0.03,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.0,
    }),
  );
  const eyeGlintMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#fff6e4',
      emissive: '#ffe4b4',
      emissiveIntensity: 0.95,
      roughness: 0.1,
    }),
  );
  const noseMat = disposables.track(
    new THREE.MeshPhysicalMaterial({
      color: '#14151a',
      roughness: 0.34,
      metalness: 0.05,
      clearcoat: 0.45,
      clearcoatRoughness: 0.28,
    }),
  );
  const pawPadMat = disposables.track(
    new THREE.MeshStandardMaterial({
      color: '#262328',
      roughness: 0.64,
      metalness: 0.02,
    }),
  );

  // =========================================================================
  // 2. Plump Cream-White Torso, Fluffy Tail & Velvety Black Shoulder Band
  // =========================================================================
  // Torso bottom sits at y = -0.006 (pressed softly into the woven straw cushion on top of bowBench!)
  const torsoGeo = disposables.track(
    createOrganicLoft(
      [
        { cx: -0.005, cy: -0.006, cz: 0, rx: 0.118, rz: 0.132, bellyBulge: 0.014 },
        { cx: 0.0, cy: 0.042, cz: 0, rx: 0.134, rz: 0.148, bellyBulge: 0.024 },
        { cx: 0.005, cy: 0.098, cz: 0, rx: 0.132, rz: 0.145, bellyBulge: 0.028 },
        { cx: 0.008, cy: 0.155, cz: 0, rx: 0.12, rz: 0.132, bellyBulge: 0.018 },
        { cx: 0.012, cy: 0.21, cz: 0, rx: 0.105, rz: 0.118, bellyBulge: 0.008 },
        { cx: 0.018, cy: 0.258, cz: 0, rx: 0.088, rz: 0.1, bellyBulge: 0.0 },
        { cx: 0.024, cy: 0.292, cz: 0, rx: 0.068, rz: 0.074, bellyBulge: 0.0 },
      ],
      40,
    ),
  );
  const torso = new THREE.Mesh(torsoGeo, whiteFurMat);
  torso.castShadow = true;
  torso.receiveShadow = true;
  panda.add(torso);

  // Cute plush round white panda tail tucked snugly at lower back above cushion
  const tail = new THREE.Mesh(
    disposables.track(new THREE.SphereGeometry(0.032, 18, 14)),
    whiteFurMat,
  );
  tail.scale.set(0.95, 0.85, 1.05);
  tail.position.set(-0.122, 0.048, 0);
  panda.add(tail);

  // Iconic Giant Panda black shoulder-and-upper-chest saddle wrapping seamlessly into both arms
  const shoulderBandGeo = disposables.track(
    createOrganicLoft(
      [
        { cx: 0.009, cy: 0.188, cz: 0, rx: 0.118, rz: 0.128, bellyBulge: 0.01 },
        { cx: 0.012, cy: 0.228, cz: 0, rx: 0.112, rz: 0.128, bellyBulge: 0.008 },
        { cx: 0.016, cy: 0.264, cz: 0, rx: 0.098, rz: 0.116, bellyBulge: 0.004 },
        { cx: 0.022, cy: 0.288, cz: 0, rx: 0.075, rz: 0.084, bellyBulge: 0.0 },
      ],
      36,
    ),
  );
  const shoulderBand = new THREE.Mesh(shoulderBandGeo, blackFurMat);
  shoulderBand.castShadow = true;
  shoulderBand.receiveShadow = true;
  panda.add(shoulderBand);

  // Rounded plush black shoulder caps blending smoothly into both furry arms
  for (const side of [-1, 1]) {
    const shCap = new THREE.Mesh(
      disposables.track(new THREE.SphereGeometry(0.056, 22, 18)),
      blackFurMat,
    );
    shCap.scale.set(1.02, 0.92, 0.95);
    shCap.position.set(0.018, 0.244, side * 0.106);
    shCap.castShadow = true;
    panda.add(shCap);
  }

  // =========================================================================
  // 3. Chubby Seated Black Hind Legs & Bear Paws Resting SOLIDLY on Bench!
  //    (Soles touch exact `benchTopOffsetY` — ZERO floating gap from any angle!)
  // =========================================================================
  const pawSoleY = benchTopOffsetY; // Exact wooden bench top surface in panda local coords
  for (const side of [-1, 1]) {
    const legGeo = disposables.track(
      createFurryLimbGeometry(
        [
          new THREE.Vector3(0.015, 0.048, side * 0.084),
          new THREE.Vector3(0.078, 0.036, side * 0.108),
          new THREE.Vector3(0.132, 0.012, side * 0.118),
          new THREE.Vector3(0.156, pawSoleY + 0.034, side * 0.114),
        ],
        [0.058, 0.056, 0.048, 0.042],
        20,
        18,
      ),
    );
    const leg = new THREE.Mesh(legGeo, blackFurMat);
    leg.castShadow = true;
    leg.receiveShadow = true;
    panda.add(leg);

    // Adorable plump seated black panda hind paw resting flat & fully inside the wooden bench!
    const hindPaw = new THREE.Group();
    hindPaw.position.set(0.165, pawSoleY + 0.028, side * 0.116);
    hindPaw.rotation.y = side * -0.18;

    const footBody = new THREE.Mesh(
      disposables.track(new THREE.SphereGeometry(0.042, 22, 16)),
      blackFurMat,
    );
    footBody.scale.set(1.18, 0.68, 0.92);
    footBody.castShadow = true;
    hindPaw.add(footBody);

    // Subtle dark palm/sole pad + 4 cute rounded panda toes facing forward
    const solePad = new THREE.Mesh(
      disposables.track(new THREE.SphereGeometry(0.024, 14, 10)),
      pawPadMat,
    );
    solePad.scale.set(0.55, 0.72, 0.92);
    solePad.position.set(0.032, -0.005, 0);
    hindPaw.add(solePad);

    const toeGeo = disposables.track(new THREE.SphereGeometry(0.0125, 12, 10));
    for (let ti = 0; ti < 4; ti++) {
      const tz = (ti - 1.5) * 0.017;
      const tx = 0.044 - Math.abs(ti - 1.5) * 0.004;
      const toe = new THREE.Mesh(toeGeo, blackFurMat);
      toe.scale.set(1.15, 0.85, 0.9);
      toe.position.set(tx, -0.008, tz);
      hindPaw.add(toe);
    }

    panda.add(hindPaw);
  }

  // =========================================================================
  // 4. Sculpted Black Furry Arms & Cute Bear Paws Gripping the Bamboo Rod!
  //    (Aligned directly onto the exact bamboo rod curve — ZERO clipping!)
  // =========================================================================
  // Port/Left arm (-Z) reaches cleanly to upper forward rod grip
  const leftArmGeo = disposables.track(
    createFurryLimbGeometry(
      [
        new THREE.Vector3(0.018, 0.244, -0.112),
        new THREE.Vector3(0.075, 0.205, -0.132),
        new THREE.Vector3(0.158, 0.212, -0.078),
        rodUpperGripLocal.clone().add(new THREE.Vector3(-0.016, -0.006, -0.016)),
      ],
      [0.05, 0.046, 0.041, 0.034],
      22,
      18,
    ),
  );
  const leftArm = new THREE.Mesh(leftArmGeo, blackFurMat);
  leftArm.castShadow = true;
  leftArm.receiveShadow = true;
  panda.add(leftArm);

  // Starboard/Right arm (+Z) reaches cleanly to lower rod butt grip
  const rightArmGeo = disposables.track(
    createFurryLimbGeometry(
      [
        new THREE.Vector3(0.018, 0.242, 0.112),
        new THREE.Vector3(0.072, 0.195, 0.128),
        new THREE.Vector3(0.138, 0.188, 0.082),
        rodLowerGripLocal.clone().add(new THREE.Vector3(-0.014, -0.006, 0.016)),
      ],
      [0.05, 0.046, 0.04, 0.034],
      22,
      18,
    ),
  );
  const rightArm = new THREE.Mesh(rightArmGeo, blackFurMat);
  rightArm.castShadow = true;
  rightArm.receiveShadow = true;
  panda.add(rightArm);

  // Sculpted plush black bear paws wrapping snugly around the bamboo rod handle
  const buildPandaGrippingPaw = (gripPos: THREE.Vector3, sideSign: -1 | 1): THREE.Group => {
    const pg = new THREE.Group();
    pg.position.copy(gripPos);
    // Plump rounded paw heel/palm sitting cleanly alongside the bamboo shaft
    const palm = new THREE.Mesh(
      disposables.track(new THREE.SphereGeometry(0.031, 18, 14)),
      blackFurMat,
    );
    palm.scale.set(1.02, 0.92, 0.94);
    palm.position.set(-0.008, -0.004, sideSign * 0.012);
    palm.castShadow = true;
    pg.add(palm);

    // 4 cute stubby furry bear toes/digits curled cleanly around the rod shaft
    const digitGeo = disposables.track(new THREE.CapsuleGeometry(0.009, 0.018, 8, 10));
    for (let di = 0; di < 4; di++) {
      const d = new THREE.Mesh(digitGeo, blackFurMat);
      const tOff = (di - 1.5) * 0.011;
      d.position.set(0.011 + tOff * 0.65, 0.006 + tOff * 0.72, -sideSign * 0.004);
      d.rotation.set(sideSign * 0.72, 0, 0.55);
      pg.add(d);
    }

    // Soft opposing thumb pad cradling the underside of the bamboo rod
    const thumb = new THREE.Mesh(
      disposables.track(new THREE.CapsuleGeometry(0.0095, 0.016, 8, 10)),
      blackFurMat,
    );
    thumb.position.set(0.005, -0.015, sideSign * 0.006);
    thumb.rotation.set(-sideSign * 0.55, 0, -0.4);
    pg.add(thumb);

    return pg;
  };
  panda.add(buildPandaGrippingPaw(rodUpperGripLocal, -1));
  panda.add(buildPandaGrippingPaw(rodLowerGripLocal, 1));

  // =========================================================================
  // 5. Layered Open-Front Straw Rain Cloak (`蓑衣`) Draping Back & Shoulders
  //    (Poetic "蓑笠" silhouette while showcasing the panda's iconic black & white front!)
  // =========================================================================
  const tier1 = new THREE.Mesh(
    disposables.track(createOpenFrontStrawCapeTier(0.114, 0.168, 0.13, 1.3, 0.78)),
    materials.strawCloak,
  );
  tier1.scale.set(0.98, 1.0, 1.14);
  tier1.position.set(-0.008, 0.228, 0);
  tier1.rotation.z = 0.06;
  tier1.castShadow = true;
  tier1.receiveShadow = true;

  const tier2 = new THREE.Mesh(
    disposables.track(createOpenFrontStrawCapeTier(0.132, 0.188, 0.145, 4.7, 0.84)),
    materials.strawCloak,
  );
  tier2.scale.set(1.0, 1.0, 1.14);
  tier2.position.set(-0.024, 0.122, 0);
  tier2.rotation.z = 0.1;
  tier2.castShadow = true;
  tier2.receiveShadow = true;
  panda.add(tier1, tier2);

  // Braided hemp straw-cloak collar cord tied neatly across the upper chest
  const cloakCordGeo = disposables.track(new THREE.TorusGeometry(0.096, 0.0085, 10, 32));
  cloakCordGeo.rotateX(Math.PI / 2);
  const cloakCord = new THREE.Mesh(cloakCordGeo, materials.ropeHemp);
  cloakCord.position.set(0.014, 0.278, 0);
  cloakCord.rotation.z = -0.14;
  panda.add(cloakCord);

  // =========================================================================
  // 6. High-Poly Sculpted Giant Panda Head, Iconic Eye Patches, Glossy Eyes,
  //    Button Nose, Gentle Muzzle & Plush Round Black Ears!
  // =========================================================================
  const headGroup = new THREE.Group();
  headGroup.name = 'panda-head';
  // Head tilts very slightly down-forward toward the fishing line & bobber with calm serene charm
  headGroup.position.set(0.036, 0.354, 0.0);
  headGroup.rotation.z = -0.06;
  panda.add(headGroup);

  const headMesh = new THREE.Mesh(
    disposables.track(createSculptedPandaHeadGeometry()),
    whiteFurMat,
  );
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headGroup.add(headMesh);

  // Soft plush cheek/muzzle pads framing the nose & gentle smile
  const muzzleGeo = disposables.track(new THREE.SphereGeometry(0.036, 24, 18));
  const muzzle = new THREE.Mesh(muzzleGeo, whiteFurMat);
  muzzle.scale.set(0.88, 0.72, 1.12);
  muzzle.position.set(0.078, -0.018, 0);
  headGroup.add(muzzle);

  for (const side of [-1, 1]) {
    const jowl = new THREE.Mesh(
      disposables.track(new THREE.SphereGeometry(0.025, 18, 14)),
      whiteFurMat,
    );
    jowl.scale.set(0.82, 0.78, 1.05);
    jowl.position.set(0.072, -0.026, side * 0.022);
    headGroup.add(jowl);
  }

  // Iconic angled teardrop velvety black eye patches + glossy dark eyes + delicate warm catchlight pinpoints!
  const patchGeo = disposables.track(new THREE.SphereGeometry(0.029, 24, 18));
  const eyeGeo = disposables.track(new THREE.SphereGeometry(0.0125, 20, 16));
  const glintGeo = disposables.track(new THREE.SphereGeometry(0.0023, 10, 8));

  for (const side of [-1, 1]) {
    // Angled oval panda eye patch hugging the curved cheek/brow cleanly
    const patch = new THREE.Mesh(patchGeo, blackFurMat);
    patch.scale.set(0.46, 1.18, 0.92);
    patch.position.set(0.074, 0.007, side * 0.04);
    patch.rotation.set(side * -0.34, side * -0.44, -0.14);
    headGroup.add(patch);

    // Glossy lifelike dark eye nestled cleanly in the upper-inner zone of the black eye patch
    const eye = new THREE.Mesh(eyeGeo, eyeGlossMat);
    eye.position.set(0.082, 0.012, side * 0.034);
    headGroup.add(eye);

    // Delicate warm lantern specular catchlight pinpoint so eyes sparkle naturally without washing out the patch
    const glint = new THREE.Mesh(glintGeo, eyeGlintMat);
    glint.position.set(0.092, 0.016, side * 0.031);
    headGroup.add(glint);
  }

  // Cute sculpted wide dark leathery panda button nose
  const nose = new THREE.Mesh(disposables.track(new THREE.SphereGeometry(0.017, 20, 16)), noseMat);
  nose.scale.set(0.76, 0.62, 1.12);
  nose.position.set(0.105, -0.007, 0);
  headGroup.add(nose);

  // Subtle dark philtrum & gentle serene panda smile curve beneath the nose
  const philtrum = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.0022, 0.0022, 0.014, 8)),
    noseMat,
  );
  philtrum.position.set(0.104, -0.02, 0);
  headGroup.add(philtrum);

  for (const side of [-1, 1]) {
    const smileCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.103, -0.026, 0),
      new THREE.Vector3(0.099, -0.03, side * 0.011),
      new THREE.Vector3(0.092, -0.026, side * 0.022),
    ]);
    const smile = new THREE.Mesh(
      disposables.track(new THREE.TubeGeometry(smileCurve, 10, 0.0021, 6, false)),
      noseMat,
    );
    headGroup.add(smile);
  }

  // Iconic Plush Round Velvety Black Panda Ears peeking out adorably beneath & beside the hat brim!
  const earOuterGeo = disposables.track(new THREE.SphereGeometry(0.039, 24, 18));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earOuterGeo, blackFurMat);
    ear.scale.set(0.64, 1.0, 1.06);
    ear.position.set(0.006, 0.064, side * 0.082);
    ear.rotation.set(side * -0.2, side * 0.16, -0.12);
    ear.castShadow = true;
    headGroup.add(ear);
  }

  // =========================================================================
  // 7. Woven Conical Bamboo Hat (`斗笠`) Tilted Gently Back to Reveal the
  //    Panda's Adorable Face & Round Black Ears While Keeping Poetic Silhouette!
  // =========================================================================
  const hatProfile = [
    new THREE.Vector2(0.005, 0.132),
    new THREE.Vector2(0.042, 0.114),
    new THREE.Vector2(0.118, 0.068),
    new THREE.Vector2(0.205, 0.022),
    new THREE.Vector2(0.254, -0.004),
    new THREE.Vector2(0.244, -0.014),
  ];
  const hatMesh = new THREE.Mesh(
    disposables.track(new THREE.LatheGeometry(hatProfile, 64)),
    materials.bambooHat,
  );
  // Perched naturally on the panda's crown and tilted gently BACKWARD (+0.30 rad) so the
  // front brim lifts cleanly above the brow & round black ears — ZERO clipping & 100% panda readability!
  hatMesh.position.set(0.006, 0.444, 0.0);
  hatMesh.rotation.z = 0.3;
  hatMesh.castShadow = true;
  hatMesh.receiveShadow = true;
  panda.add(hatMesh);

  // Flush braided dark bamboo rim parented directly to hatMesh (zero gap!)
  const hatRim = new THREE.Mesh(
    disposables.track(new THREE.TorusGeometry(0.25, 0.0065, 14, 64)),
    materials.darkTrimWood,
  );
  hatRim.rotation.x = Math.PI / 2;
  hatRim.position.set(0, -0.006, 0);
  hatMesh.add(hatRim);

  // Snug woven inner crown band anchoring the conical hat physically onto the panda's head
  const innerCrown = new THREE.Mesh(
    disposables.track(new THREE.CylinderGeometry(0.062, 0.074, 0.032, 24, 1, true)),
    materials.darkTrimWood,
  );
  innerCrown.position.set(0, 0.018, 0);
  hatMesh.add(innerCrown);

  // Delicate dark hemp chin-cord looping down from the hat inner brim under the panda's chin
  const chinCordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.018, 0.422, -0.076),
    new THREE.Vector3(0.056, 0.345, -0.072),
    new THREE.Vector3(0.088, 0.285, 0.0),
    new THREE.Vector3(0.056, 0.345, 0.072),
    new THREE.Vector3(0.018, 0.422, 0.076),
  ]);
  const chinCord = new THREE.Mesh(
    disposables.track(new THREE.TubeGeometry(chinCordCurve, 26, 0.0032, 8, false)),
    materials.ropeHemp,
  );
  panda.add(chinCord);

  return panda;
}
