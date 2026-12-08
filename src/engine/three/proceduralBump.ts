import {
  abs,
  cross,
  dFdx,
  dFdy,
  dot,
  faceDirection,
  float,
  length,
  max,
  min,
  normalize,
  normalView,
  positionView,
  sign,
} from 'three/tsl';
import type * as THREE from 'three/webgpu';

/**
 * True GPU screen-space derivative bump mapping for procedural TSL height fields
 * (Mikkelsen 2010, "Bump Mapping Unparametrized Surfaces on the GPU").
 *
 * Unlike Three.js's built-in `bumpMap()` (which only offsets TextureNode UVs and
 * returns zero perturbation on `positionWorld`/`positionLocal` procedural noise),
 * this evaluates `dFdx(height)` / `dFdy(height)` once per pixel in true world-space
 * slope units (`reliefMeters`), naturally anti-aliasing with camera distance and
 * clamping grazing slopes so normals never invert or produce NaN artifacts.
 */
export function proceduralBumpNormal(
  heightNode: THREE.Node<'float'>,
  reliefMeters: number | THREE.Node<'float'> = 0.012,
): THREE.Node<'vec3'> {
  const scale = typeof reliefMeters === 'number' ? float(reliefMeters) : reliefMeters;
  const dPx = dFdx(positionView);
  const dPy = dFdy(positionView);
  const vN = normalize(normalView);

  const r1 = cross(dPy, vN);
  const r2 = cross(vN, dPx);
  const fDet = dot(dPx, r1).mul(faceDirection);
  const denom = max(abs(fDet), float(1e-7));

  const dHdx = dFdx(heightNode).mul(scale);
  const dHdy = dFdy(heightNode).mul(scale);
  const vGrad = sign(fDet).mul(r1.mul(dHdx).add(r2.mul(dHdy)));

  const rawSlope = vGrad.div(denom);
  const slopeLen = length(rawSlope);
  const clampedSlope = rawSlope.mul(min(slopeLen, float(1.1)).div(max(slopeLen, float(1e-6))));

  return normalize(vN.sub(clampedSlope));
}
