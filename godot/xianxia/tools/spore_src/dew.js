// P13 DewOptics：露珠像一颗小透镜——里面映出倒立、被压缩的背景（屏幕空间折射），边缘按菲涅尔反射林间环境，
// 向着太阳的一侧有一个很亮的高光点。近处的露珠用细分球，远处用粗球；宿主菌菇成熟之前不出现。
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { shared, GLSL_SHADOW } from "./materials.js";
import { GLSL_FOREST_ENV } from "./lighting.js";

function dropGeo(detail) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute("normal"); g.deleteAttribute("uv"); g = mergeVertices(g);
  g.scale(1, 0.82, 1); g.translate(0, -0.12, 0);              // 略压扁，底部贴在表面上
  g.computeVertexNormals();
  return g;
}

export function makeDew(dew, sky, maxNear) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, ...sky, tOpaque: { value: null }, uHasOpaque: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) } },
    vertexShader: /* glsl */`
      uniform float uGrowT; attribute float aBirth;
      varying vec3 vN, vW; varying vec4 vC;
      void main(){
        mat4 M = modelMatrix * instanceMatrix;
        vec4 w = M * vec4(position, 1.);
        vW = w.xyz; vN = normalize(mat3(M) * normal);
        vC = projectionMatrix * viewMatrix * M * vec4(0., 0., 0., 1.);
        gl_Position = projectionMatrix * viewMatrix * w;
        if (uGrowT < aBirth) gl_Position = vec4(2., 2., 2., 1.);    // 宿主还没长成：不画
      }`,
    fragmentShader: /* glsl */`
      #include <packing>
      uniform sampler2D tOpaque; uniform float uHasOpaque, uFogDensity, uFogHeight; uniform vec2 uRes;
      uniform vec3 uSunDir, uSunColor, uFogColor, uFogSun;
      varying vec3 vN, vW; varying vec4 vC;
      ${GLSL_SHADOW}
      ${GLSL_FOREST_ENV}
      void main(){
        vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
        float nv = max(dot(N, V), 0.);
        float fres = .02 + .98 * pow(1. - nv, 5.);
        vec2 suv = gl_FragCoord.xy / uRes, cuv = (vC.xy / vC.w) * .5 + .5;
        // 球透镜：以露珠中心为轴把背景翻转并压缩（看到的范围比露珠本身大三倍）
        vec2 ruv = clamp(cuv - (suv - cuv) * 3.2, 0.002, .998);
        vec3 refr = uHasOpaque > .5 ? texture2D(tOpaque, ruv).rgb : forestEnv(refract(-V, N, .75), uSunDir, uSunColor);
        refr *= vec3(.92, .97, 1.);
        vec3 R = reflect(-V, N);
        vec3 refl = forestEnv(R, uSunDir, uSunColor);
        float vis = sunShadow(vW + N * .004) * canopyGap(vW, uSunDir);
        float spec = pow(max(dot(R, uSunDir), 0.), 1400.) * 90. * vis;
        float rim = smoothstep(.45, .95, 1. - nv);                   // 内反射造成的暗边
        float caustic = pow(max(dot(N, -uSunDir), 0.), 5.) * .55 * vis; // 光从另一侧聚出来的亮斑
        vec3 col = mix(refr, refl, fres) * (1. - .6 * rim) + uSunColor * (spec + caustic);
        float d = length(vW - cameraPosition);
        col = mix(col, uFogColor, 1. - exp(-d * uFogDensity * exp(-max(vW.y, 0.) * uFogHeight)));
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const n = dew.length;
  const near = new THREE.InstancedMesh(dropGeo(2), mat, Math.max(1, maxNear));
  const far = new THREE.InstancedMesh(dropGeo(0), mat, Math.max(1, n));   // 远处的露珠只有一两个像素：20 个三角形足够
  for (const m of [near, far]) {
    m.geometry.setAttribute("aBirth", new THREE.InstancedBufferAttribute(new Float32Array(m.count), 1));
    m.frustumCulled = false; m.layers.set(1); m.count = 0;
  }
  const mats = dew.map(d => new THREE.Matrix4().compose(new THREE.Vector3(d.x, d.y, d.z), new THREE.Quaternion(), new THREE.Vector3(d.r, d.r, d.r)));
  const last = new THREE.Vector3(1e9, 0, 0);
  // 离镜头最近、且在屏幕上够大的那一批用细分球
  function update(camPos, nearCount, force = false) {
    if (!force && last.distanceToSquared(camPos) < 0.01) return;
    last.copy(camPos);
    const order = dew.map((d, i) => [i, ((d.x - camPos.x) ** 2 + (d.y - camPos.y) ** 2 + (d.z - camPos.z) ** 2) / (d.r * d.r)]).sort((a, b) => a[1] - b[1]);
    near.count = 0; far.count = 0;
    order.forEach(([i], k) => {
      const m = k < nearCount ? near : far, j = m.count++;
      m.setMatrixAt(j, mats[i]); m.geometry.attributes.aBirth.setX(j, dew[i].birth);
    });
    for (const m of [near, far]) { m.instanceMatrix.needsUpdate = true; m.geometry.attributes.aBirth.needsUpdate = true; }
  }
  return { near, far, material: mat, update };
}
