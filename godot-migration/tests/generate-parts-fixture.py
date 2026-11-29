"""Construct three actual glTF mesh nodes with duplicate names and hierarchy."""
import json, struct, sys
from pathlib import Path
raw=Path(sys.argv[1]).read_bytes()
magic,version,size,n,kind=struct.unpack_from("<IIIII",raw)
assert magic==0x46546c67 and version==2 and size==len(raw) and kind==0x4e4f534a
doc=json.loads(raw[20:20+n])
assert doc["meshes"]
doc["nodes"]=[{"name":"重复","mesh":0,"children":[1]},{"name":"重复","mesh":0,"translation":[0.2,0,0]},{"name":"重复","mesh":0,"translation":[-0.2,0,0]}]
doc["scenes"]=[{"nodes":[0,2]}]
doc["scene"]=0
meta=json.dumps(doc,separators=(",",":"),ensure_ascii=False).encode()
meta+=b" "*(-len(meta)%4)
tail=raw[20+n:]
out=struct.pack("<IIIII",magic,version,20+len(meta)+len(tail),len(meta),kind)+meta+tail
Path(sys.argv[2]).write_bytes(out)
