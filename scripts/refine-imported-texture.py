#!/usr/bin/env python3
"""Create a separate GLB with material-scoped, alpha-safe base-color refinement.
Requires Pillow. Never modifies the source or shared texture bindings.
"""
import argparse, copy, hashlib, io, json, math, struct
from pathlib import Path
from PIL import Image, ImageFilter, ImageChops


def need(ok, msg):
    if not ok: raise ValueError(msg)


def parse(raw):
    need(len(raw) >= 28 and struct.unpack_from('<III',raw)==(0x46546c67,2,len(raw)), 'Invalid GLB 2.0')
    n, kind=struct.unpack_from('<II',raw,12)
    need(n%4==0 and kind==0x4e4f534a and 20+n+8<=len(raw),'Invalid JSON chunk')
    doc=json.loads(raw[20:20+n]); m,kind=struct.unpack_from('<II',raw,20+n)
    need(m%4==0 and kind==0x004e4942 and 28+n+m==len(raw),'Expected single BIN chunk')
    need(len(doc['buffers'])==1 and 'uri' not in doc['buffers'][0], 'External buffers unsupported')
    size=doc['buffers'][0]['byteLength']; need(0<size<=m and m-size<=3,'Invalid buffer size')
    return doc, bytearray(raw[28+n:28+n+size])


def pack(doc, buf):
    doc['buffers'][0]['byteLength']=len(buf)
    j=json.dumps(doc,ensure_ascii=False,separators=(',',':')).encode(); j+=b' '*(-len(j)%4)
    b=bytes(buf)+b'\0'*(-len(buf)%4)
    out=struct.pack('<III',0x46546c67,2,28+len(j)+len(b))+struct.pack('<II',len(j),0x4e4f534a)+j+struct.pack('<II',len(b),0x004e4942)+b
    need(len(out)<=150_000_000,'Exceeds current app GLB size limit')
    return out


def image_data(doc, buf, index):
    im=doc['images'][index]; need('uri' not in im and im.get('mimeType') in ('image/png','image/jpeg'),'Only embedded PNG/JPEG supported')
    v=doc['bufferViews'][im['bufferView']]; off=v.get('byteOffset',0); n=v['byteLength']
    need(v['buffer']==0 and 0<=off and 0<n<=32_000_000 and off+n<=len(buf),'Invalid embedded image')
    return bytes(buf[off:off+n])


def refine(doc, buf, slot, strength, rough=None, normal=None):
    need(0<=slot<len(doc['materials']),'Unknown material slot')
    need(math.isfinite(strength) and 0<=strength<=1,'Strength must be 0..1')
    mat=doc['materials'][slot]; p=mat.setdefault('pbrMetallicRoughness',{})
    need('KHR_materials_unlit' not in mat.get('extensions',{}),'Unlit material left unchanged')
    if rough is not None:
        need(math.isfinite(rough) and 0<=rough<=1,'Invalid roughness'); p['roughnessFactor']=rough
    if normal is not None:
        need(math.isfinite(normal) and 0<=normal<=2 and 'normalTexture' in mat,'No normal texture or invalid scale'); mat['normalTexture']['scale']=normal
    ref=p.get('baseColorTexture'); report={'slot':slot,'name':mat.get('name',''),'strength':strength,'roughnessFactor':p.get('roughnessFactor',1),'normalScale':mat.get('normalTexture',{}).get('scale',1)}
    if strength==0 or ref is None: return report
    old=doc['textures'][ref['index']]; need('extensions' not in old and 'source' in old,'Compressed or alternate texture source unsupported')
    source=image_data(doc,buf,old['source'])
    with Image.open(io.BytesIO(source)) as im:
        need(0<im.width<=8192 and 0<im.height<=8192 and im.width*im.height<=16_777_216,'Refinement memory budget exceeded')
        rgba=im.convert('RGBA'); icc=im.info.get('icc_profile')
    rgb=rgba.convert('RGB'); alpha=rgba.getchannel('A')
    # Only sharpen locally opaque interiors; preserve translucent and cutout edges exactly.
    safe=alpha.filter(ImageFilter.MinFilter(7)).point(lambda x:255 if x==255 else 0)
    tuned=rgb.filter(ImageFilter.UnsharpMask(radius=1.0,percent=round(30*strength),threshold=4))
    result=Image.composite(tuned,rgb,safe); result.putalpha(alpha)
    need(ImageChops.difference(result.getchannel('A'),alpha).getbbox() is None,'Alpha changed')
    out=io.BytesIO(); result.save(out,format='PNG',compress_level=6,**({'icc_profile':icc} if icc else {})); data=out.getvalue()
    if ImageChops.difference(result.convert('RGB'),rgb).getbbox() is None:
        report['texture']='unchanged';return report
    need(len(data)<=32_000_000,'Refined image exceeds import budget')
    need(len(doc['images'])<64,'Image count exceeds app budget')
    buf.extend(b'\0'*(-len(buf)%4)); off=len(buf);buf.extend(data)
    views=doc['bufferViews']; views.append({'buffer':0,'byteOffset':off,'byteLength':len(data)})
    images=doc['images'];images.append({'name':'Starling_refined_'+str(slot),'mimeType':'image/png','bufferView':len(views)-1})
    textures=doc['textures'];clone=copy.deepcopy(old);clone['source']=len(images)-1;textures.append(clone);ref['index']=len(textures)-1
    report.update({'texture':'new copy','width':rgba.width,'height':rgba.height,'source_sha256':hashlib.sha256(source).hexdigest(),'derived_sha256':hashlib.sha256(data).hexdigest()})
    return report


def main():
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('source',type=Path);a.add_argument('--output',type=Path);a.add_argument('--slot',type=int);a.add_argument('--strength',type=float,default=.5);a.add_argument('--roughness',type=float);a.add_argument('--normal-scale',type=float);args=a.parse_args()
    raw=args.source.read_bytes();doc,buf=parse(raw)
    if args.slot is None:
        print(json.dumps([{'slot':i,'name':m.get('name',''),'alphaMode':m.get('alphaMode','OPAQUE'),'baseColorTexture':m.get('pbrMetallicRoughness',{}).get('baseColorTexture'),'normalTexture':m.get('normalTexture')} for i,m in enumerate(doc.get('materials',[]))],ensure_ascii=False,indent=2));return
    need(args.output is not None and args.output.resolve()!=args.source.resolve(),'Separate output path required')
    info=refine(doc,buf,args.slot,args.strength,args.roughness,args.normal_scale);result=pack(doc,buf);parse(result)
    with args.output.open('xb') as f:f.write(result)
    print(json.dumps(info,ensure_ascii=False,indent=2))

if __name__=='__main__':main()
