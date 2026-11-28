#!/usr/bin/env python3
"""Local original-certificate APK v2 signing; never exports private key or password."""
import argparse, base64, getpass, hashlib, io, json, os, struct, zipfile, zlib
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

CERT = '065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba'
MAGIC = b'APK Sig Block 42'
ALG = 0x0103

def require(ok, msg):
    if not ok: raise ValueError(msg)

def sha(data): return hashlib.sha256(data).hexdigest()
def u32(n): return struct.pack('<I', n)
def u64(n): return struct.pack('<Q', n)
def lp(data): return u32(len(data)) + data
def split_lp(data):
    require(len(data) >= 4, 'Invalid length prefix')
    n = struct.unpack_from('<I', data)[0]
    require(n <= len(data)-4, 'Truncated length field')
    return data[4:4+n], data[4+n:]

def split_apk(data):
    e = data.rfind(b'PK\x05\x06')
    require(e >= 0 and e+22 <= len(data) and e+22+struct.unpack_from('<H',data,e+20)[0] == len(data), 'Invalid ZIP EOCD')
    cd = struct.unpack_from('<I',data,e+16)[0]
    require(24 <= cd <= e and data[cd-16:cd] == MAGIC, 'Expected APK signing block')
    size = struct.unpack_from('<Q',data,cd-24)[0]
    start = cd-size-8
    require(start >= 0 and size >= 24 and struct.unpack_from('<Q',data,start)[0] == size, 'Invalid APK signing block')
    return data[:start], data[start:cd], data[cd:e], data[e:]

def eocd_at(eocd, offset):
    end = bytearray(eocd); struct.pack_into('<I',end,16,offset); return bytes(end)

def digest(parts):
    chunks=[]
    for part in parts:
        for i in range(0,len(part),1048576):
            chunk=part[i:i+1048576]
            chunks.append(hashlib.sha256(b'\xa5'+u32(len(chunk))+chunk).digest())
    return hashlib.sha256(b'\x5a'+u32(len(chunks))+b''.join(chunks)).digest()

def pub_der(key):
    return key.public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)

def sign_apk(raw, key, cert_der):
    cert=x509.load_der_x509_certificate(cert_der)
    require(isinstance(key,rsa.RSAPrivateKey) and pub_der(key.public_key())==pub_der(cert.public_key()),'Key does not match certificate')
    pre,_,cd,end=split_apk(raw)
    pre+=bytes((-len(pre))%4096)
    d=digest([pre,cd,eocd_at(end,len(pre))])
    sd=lp(lp(u32(ALG)+lp(d)))+lp(lp(cert_der))+lp(b'')
    sig=key.sign(sd,padding.PKCS1v15(),hashes.SHA256())
    signer=lp(sd)+lp(lp(u32(ALG)+lp(sig)))+lp(pub_der(key.public_key()))
    value=lp(lp(signer))
    pair=u64(4+len(value))+u32(0x7109871a)+value
    pad=(- (len(pair)+32))%4096
    if pad:
        if pad<12: pad+=4096
        pair+=u64(pad-8)+u32(0x42726577)+bytes(pad-12)
    block=u64(len(pair)+24)+pair+u64(len(pair)+24)+MAGIC
    return pre+block+cd+eocd_at(end,len(pre)+len(block))

def verify_apk(data, expected):
    pre,block,cd,end=split_apk(data); p=8; v=None
    while p<len(block)-24:
        n=struct.unpack_from('<Q',block,p)[0]
        require(n>=4 and p+8+n<=len(block)-24,'Invalid APK pair')
        if struct.unpack_from('<I',block,p+8)[0]==0x7109871a:
            require(v is None,'Duplicate v2 block'); v=block[p+12:p+8+n]
        p+=8+n
    require(v is not None and p==len(block)-24,'No valid v2 block')
    seq,r=split_lp(v); signer,r2=split_lp(seq); require(not r and not r2,'Expected one signer')
    sd,r=split_lp(signer); sigs,r=split_lp(r); pub,r=split_lp(r); require(not r,'Invalid signer')
    ds,r=split_lp(sd); certs,r=split_lp(r); attrs,r=split_lp(r); require(not attrs and not r,'Unexpected signed attributes')
    d,r=split_lp(ds); cert_der,r2=split_lp(certs); sig,r3=split_lp(sigs)
    require(not r and not r2 and not r3 and d[:4]==u32(ALG) and sig[:4]==u32(ALG),'Unexpected signature algorithm')
    d,r=split_lp(d[4:]); sig,r2=split_lp(sig[4:]); require(not r and not r2,'Unexpected trailing data')
    require(sha(cert_der)==expected,'Certificate mismatch')
    cert=x509.load_der_x509_certificate(cert_der); require(pub_der(cert.public_key())==pub,'Public key mismatch')
    cert.public_key().verify(sig,sd,padding.PKCS1v15(),hashes.SHA256())
    require(d==digest([pre,cd,eocd_at(end,len(pre))]),'APK content digest mismatch')
    require((len(pre)+len(block))%4096==0,'Signing block alignment mismatch')
    with zipfile.ZipFile(io.BytesIO(data)) as z: require(z.testzip() is None,'ZIP CRC failed')

def metadata(raw, signed, run, version, name, expected=CERT):
    verify_apk(signed,expected)
    a,_,cd,end=split_apk(raw); b,block,cd2,end2=split_apk(signed)
    pad=len(b)-len(a)
    require(0<=pad<4096 and b==a+bytes(pad) and cd==cd2 and eocd_at(end,0)==eocd_at(end2,0),'Signed APK is not derived from selected build')
    return dict(runId=run,versionCode=version,versionName=name,padding=pad,inputSha256=sha(raw),outputSha256=sha(signed),signingBlockZ=base64.b64encode(zlib.compress(block,9)).decode())

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--build',type=Path,required=True,help='APK or original CI artifact ZIP')
    ap.add_argument('--backup',type=Path,help='Original encrypted signing backup ZIP')
    ap.add_argument('--signed',type=Path,help='Existing signed APK; verification/metadata only')
    ap.add_argument('--run',type=int,required=True); ap.add_argument('--version',type=int,required=True); ap.add_argument('--name',required=True)
    ap.add_argument('--output',type=Path,required=True,help='New signed APK output (signing mode only)')
    ap.add_argument('--metadata',type=Path,required=True)
    args=ap.parse_args()
    require(bool(args.backup)!=bool(args.signed),'Choose one of --backup or --signed')
    require(args.run>0 and 57<=args.version<1000000,'Invalid release numbers')
    if args.build.suffix=='.zip':
        with zipfile.ZipFile(args.build) as z: raw=z.read('app-debug.apk')
    else: raw=args.build.read_bytes()
    if args.signed: signed=args.signed.read_bytes()
    else:
        with zipfile.ZipFile(args.backup) as z:
            pem=z.read('Starling-signing-backup/migration-key.encrypted.pem'); cert=z.read('Starling-signing-backup/migration-cert.der')
        require(sha(cert)==CERT,'Original certificate mismatch; stop')
        password=getpass.getpass('Original signing backup password (local only): ').encode()
        try: key=serialization.load_pem_private_key(pem,password=password)
        finally: del password
        signed=sign_apk(raw,key,cert); del key
    meta=metadata(raw,signed,args.run,args.version,args.name)
    if not args.signed:
        with args.output.open('xb') as f: f.write(signed)
    with args.metadata.open('x',encoding='utf-8') as f: json.dump(meta,f,indent=2); f.write('\n')
    print('Verified original certificate and APK content; SHA256:',meta['outputSha256'])
    print('Metadata:',args.metadata,'(cloud apksigner/zipalign/aapt checks still required)')

if __name__=='__main__': main()
