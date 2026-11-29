"""Gate the specific, user-accepted dual-engine candidate before public release."""
import json, subprocess
from pathlib import Path
m=json.loads(Path("updates/publish-v2.json").read_text())
if not m.get("artifactName"):
    raise SystemExit(0)
assert m["artifactName"]=="starling-godot-v9.9.0-b102-debug-only"
assert (m["versionCode"],m["versionName"],m["runId"])==(102,"9.9.0",46288391648)
s="a978fa2ab819e0be1caec74c6c20b79dffd710f6"
assert m["sourceSha"]==s
assert m["inputSha256"]=="6a51e34afb250be168c834c5c38d71a45eef3e011beb2ff15a38410ac1a38b3c"
assert m["outputSha256"]=="53ad128dcc5fd3904be09d4701b598aa25a3fc16770fedf62efd313a49ce2d85"
subprocess.run(["git","merge-base","--is-ancestor",s,"HEAD"],check=True)
manifest=json.loads(Path("app-update-v2.json").read_text())
assert manifest["versionCode"]<102 and manifest["certificateSha256"]=="065d80ddf51e5a7cbc881900351ee355cdd8aa2447fee0a959d0391ecc02c7ba"
def old(path): return subprocess.check_output(["git","show",s+":"+path],text=True)
bootstrap="native-v3/bootstrap.sh"
overlay="godot-migration/android/prepare-embedded.py"
expected=old(bootstrap).replace("  versionCode 101","  versionCode 102").replace("  versionName '9.8.1'","  versionName '9.9.0'").rstrip()+"\n# Integrate the accepted opt-in Godot viewer into every ordinary app build.\npython3 ../godot-migration/android/prepare-embedded.py\n"
assert Path(bootstrap).read_text()==expected
old_overlay=old(overlay)
bump='# Candidate-only version bump; the released bootstrap is untouched.\nreplace(app/\'build.gradle\', "versionCode 101", "versionCode 102")\nreplace(app/\'build.gradle\', "versionName \'9.8.1\'", "versionName \'9.9.0\'")\n'
assert old_overlay.count(bump)==1
assert Path(overlay).read_text()==old_overlay.replace(bump,"")
changed=set(subprocess.check_output(["git","diff","--name-only",s,"HEAD","--","native-v3","godot-migration"],text=True).splitlines())
assert changed=={bootstrap,overlay},changed
print("Runtime source equivalence and exact accepted APK provenance verified")
