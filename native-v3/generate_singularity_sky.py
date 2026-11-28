#!/usr/bin/env python3
"""Generate independent 2048x1024 equirectangular linear RGBE sky, no external textures."""
import math
import random
import sys
from pathlib import Path

W, H = 2048, 1024
rng = random.Random(71)
stars = {}
for _ in range(3800):
    x = rng.randrange(W)
    y = int((math.asin(rng.uniform(-1, 1)) / math.pi + .5) * H)
    y = min(H - 1, max(0, y))
    strength = rng.uniform(.09, .36) if rng.random() < .96 else rng.uniform(.45, 1.7)
    tone = rng.choice(((.72,.82,1.),(.92,.95,1.),(1.,.84,.66)))
    stars[x,y] = tuple(strength*v for v in tone)
# Periodic longitude terms guarantee an unbroken wrap; latitude fades at poles.
lons = [2*math.pi*x/W for x in range(W)]
bands = [(math.sin(l+.3), math.sin(3*l+1.4), math.cos(5*l-.7),
          math.sin(11*l+.8), math.cos(23*l)) for l in lons]
def rgbe(r,g,b):
    v=max(r,g,b)
    if v < 1e-32:
        return (0,0,0,0)
    m,e=math.frexp(v)
    f=m*256/v
    return (min(255,int(r*f)),min(255,int(g*f)),min(255,int(b*f)),e+128)
out=Path(sys.argv[1])
out.parent.mkdir(parents=True,exist_ok=True)
with out.open("wb") as f:
    f.write(f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {H} +X {W}\n".encode())
    for y in range(H):
        lat=(y+.5)/H*math.pi-math.pi/2
        pole=math.cos(lat)**2
        rows=[bytearray(W) for _ in range(4)]
        for x,(s1,s3,c5,s11,c23) in enumerate(bands):
            center=.33*s1+.11*s3
            q=lat-center
            cloud=math.exp(-((q/.27)**2))*pole
            grain=.52+.20*math.sin(lat*31+s11*2)+.14*c5+.11*c23
            violet=math.exp(-(((q-.18)/.13)**2))*pole*(.5+.5*s3)
            r=.0015+.009*cloud*grain+.008*violet
            g=.0020+.012*cloud*grain+.002*violet
            b=.0040+.029*cloud*grain+.019*violet
            if (x,y) in stars:
                sr,sg,sb=stars[x,y]
                r+=sr;g+=sg;b+=sb
            for c,v in enumerate(rgbe(r,g,b)):
                rows[c][x]=v
        f.write(bytes((2,2,W>>8,W&255)))
        for row in rows:
            for start in range(0,W,128):
                block=row[start:start+128]
                f.write(bytes((len(block),))); f.write(block)
print(f"Generated {W}x{H} HDR: {out.stat().st_size} bytes, {len(stars)} stars")
