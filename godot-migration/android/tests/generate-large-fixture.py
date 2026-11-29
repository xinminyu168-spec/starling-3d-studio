#!/usr/bin/env python3
"""Generate a deterministic dense indexed GLB, not padding or private user assets."""
import array
import json
import math
import struct
import sys
from pathlib import Path

n = 850
side = n + 1
pos = array.array("f")
normal = array.array("f")
uv = array.array("f")
indices = array.array("I")
assert pos.itemsize == normal.itemsize == uv.itemsize == indices.itemsize == 4
for y in range(side):
    v = y / n
    for x in range(side):
        u = x / n
        a, b = 2 * u - 1, 2 * v - 1
        z = .15 * math.sin(4 * a) * math.cos(4 * b)
        dx = .6 * math.cos(4 * a) * math.cos(4 * b)
        dy = -.6 * math.sin(4 * a) * math.sin(4 * b)
        l = math.sqrt(dx * dx + dy * dy + 1)
        pos.extend((a, b, z))
        normal.extend((-dx / l, -dy / l, 1 / l))
        uv.extend((u, v))
for y in range(n):
    for x in range(n):
        i = y * side + x
        indices.extend((i, i + 1, i + side, i + 1, i + side + 1, i + side))
arrays = [pos, normal, uv, indices]
if sys.byteorder != "little":
    for a in arrays:
        a.byteswap()
chunks = [a.tobytes() for a in arrays]
offset = 0
views = []
for i, data in enumerate(chunks):
    views.append(dict(buffer=0, byteOffset=offset, byteLength=len(data), target=34963 if i == 3 else 34962))
    offset += len(data)
count = side * side
doc = {
    "asset": {"version":"2.0","generator":"Starling deterministic geometry stress"},
    "scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
    "meshes":[{"primitives":[{"attributes":{"POSITION":0,"NORMAL":1,"TEXCOORD_0":2},"indices":3,"material":0}]}],
    "materials":[{"doubleSided":True,"pbrMetallicRoughness":{"baseColorFactor":[.9,.42,.12,1],"metallicFactor":0,"roughnessFactor":.85}}],
    "buffers":[{"byteLength":offset}],"bufferViews":views,
    "accessors":[
        {"bufferView":0,"componentType":5126,"count":count,"type":"VEC3","min":[-1,-1,-.15],"max":[1,1,.15]},
        {"bufferView":1,"componentType":5126,"count":count,"type":"VEC3"},
        {"bufferView":2,"componentType":5126,"count":count,"type":"VEC2"},
        {"bufferView":3,"componentType":5125,"count":len(indices),"type":"SCALAR","min":[0],"max":[count-1]}
    ]
}
meta = json.dumps(doc,separators=(",",":")).encode()
meta += b" " * (-len(meta) % 4)
total = 28 + len(meta) + offset
assert 32_000_000 < total < 64_000_000
with Path(sys.argv[1]).open("wb") as out:
    out.write(struct.pack("<III",0x46546c67,2,total))
    out.write(struct.pack("<II",len(meta),0x4e4f534a))
    out.write(meta)
    out.write(struct.pack("<II",offset,0x004e4942))
    for data in chunks:
        out.write(data)
print(f"GLB {total} bytes, {count} vertices, {len(indices)//3} triangles")
