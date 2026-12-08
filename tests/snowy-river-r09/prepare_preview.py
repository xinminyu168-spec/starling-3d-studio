#!/usr/bin/env python3
from pathlib import Path
import sys
abi=sys.argv[1]
assert abi in ('arm64-v8a','x86_64')
root=Path('native-v3/app')
def replace(p,a,b):
    s=p.read_text()
    assert s.count(a)==1,(str(p),a)
    p.write_text(s.replace(a,b))
p=root/'build.gradle'
replace(p,"applicationId 'com.xs.character.viewer'","applicationId 'com.xs.character.viewer.snowypreview'")
replace(p,"versionName '9.9.1'","versionName '9.9.1-R09-preview'")
replace(p,"abiFilters 'arm64-v8a'","abiFilters '"+abi+"'")
replace(p,"minSdk 26","minSdk 26\n  testInstrumentationRunner 'androidx.test.runner.AndroidJUnitRunner'")
with p.open('a') as f:
    f.write("""
dependencies {
 androidTestImplementation 'androidx.test:runner:1.6.2'
 androidTestImplementation 'androidx.test:core:1.6.1'
 androidTestImplementation 'androidx.test.ext:junit:1.2.1'
}
""")
p=root/'src/main/AndroidManifest.xml'
replace(p,'android:authorities="com.xs.character.viewer.updates"','android:authorities="com.xs.character.viewer.snowypreview.updates"')
replace(p,'android:label="星灵 · 3D 查看器"','android:label="星灵 · R09 雪景测试版"')
replace(p,' <uses-permission android:name="android.permission.INTERNET"/>','')
replace(p,' <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/>','')
p=root/'src/main/java/com/starling/filament/MainActivity.kt'
replace(p,'private fun sync(approved:String?=null,manual:Boolean=false) {','private fun sync(approved:String?=null,manual:Boolean=false) {\n  if(packageName.endsWith(".snowypreview"))return')
p=root/'src/main/java/com/starling/filament/AppUpdates.kt'
replace(p,'fun start(){if(running)return;','fun start(){if(activity.packageName.endsWith(".snowypreview"))return;if(running)return;')
replace(p,'private fun check(manual:Boolean,approved:ApprovedUpdate?){','private fun check(manual:Boolean,approved:ApprovedUpdate?){\n  if(activity.packageName.endsWith(".snowypreview")){if(manual)notify("R09 离线测试版，不连接正式更新");return}')
