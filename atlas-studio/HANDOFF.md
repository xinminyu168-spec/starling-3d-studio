# Atlas Studio / ATLAS-002

Release 2.0 expands the WebGL 2 gallery from commit ee99444a8eb50c06ee92a8ecdd914803d1c68a99. It changes only atlas-studio. The existing arbor-earth gallery, Android projects and workflows are unchanged. No Unreal files are required.

The entry point accepts a scene ID in the hash. Use ?detail#coupe to open a detail camera, ?show#delta to hide the interface and compare.html#station for a slider with screenshots of both versions. Each release renders its own camera and animation time.

Unpack Atlas-source.zip, run npm ci and npm run build with Node.js 24. The output is an offline Atlas.html file. Run node tools/web.mjs Atlas.html qa/pages to split the production entry into cacheable media modules. The older media modules remain available for cached HTML. Offline navigation to the habitat editor uses Arbor.html from the separate arbor-earth build.

All 18 default cameras were checked in offline Chrome at a 1600 x 900 viewport with an RTX 3060 and a 2080 x 1170 render buffer. After warmup the application submitted about 60 frames/s over a two-second sample for each scene. This measures draw submissions on the tested desktop. It does not measure initial loads or phone hardware. Navigation was also checked at a 390 x 844 viewport. Scene controls, high and low quality, lighting, both studio options, detail and reset cameras, PNG download and six static binary glTF exports were checked. The model archive includes the validation results. All six exports have zero gltf-validator errors and warnings. See README.md for approximations and asset credits.
