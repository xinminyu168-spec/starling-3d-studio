#!/usr/bin/env python3
"""Generate a tiny original-project calibration fixture with an R08-named animation.
Not the Snowy River production model."""
import base64,json,struct
from pathlib import Path
p=Path('tests/android/pbr-calibration.glb.b64')
b=base64.b64decode(p.read_text().strip(),validate=True)
n=struct.unpack_from('<I',b,12)[0]
g=json.loads(b[20:20+n])
payload=bytearray(b[28+n:28+n+g['buffers'][0]['byteLength']])
def accessor(values,kind,count,minmax=None):
    while len(payload)%4:payload.append(0)
    off=len(payload);payload.extend(struct.pack('<'+'f'*len(values),*values))
    view=len(g['bufferViews'])
    g['bufferViews'].append(dict(buffer=0,byteOffset=off,byteLength=len(values)*4))
    ix=len(g['accessors'])
    a=dict(bufferView=view,componentType=5126,type=kind,count=count)
    if minmax:a.update(min=minmax[0],max=minmax[1])
    g['accessors'].append(a);return ix
t=accessor([0,1,2,24],'SCALAR',4,([0],[24]))
v=accessor([0,0,0,1,0,0,0,0,0,0,0,0],'VEC3',4)
g['animations']=[dict(name='R05_Winter_River_Loop_24s',samplers=[dict(input=t,output=v,interpolation='LINEAR')],channels=[dict(sampler=0,target=dict(node=0,path='translation'))])]
g['asset']['generator']='R08 synthetic animated calibration fixture'
g['buffers'][0]['byteLength']=len(payload)
j=json.dumps(g,separators=(',',':')).encode();j+=b' '*((-len(j))%4)
payload+=b'\0'*((-len(payload))%4)
out=struct.pack('<4sIIII',b'glTF',2,28+len(j)+len(payload),len(j),0x4e4f534a)+j+struct.pack('<II',len(payload),0x004e4942)+payload
Path('native-v3/app/src/main/assets/test-r08-animated.glb').write_bytes(out)
