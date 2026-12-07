# Launch logs

Lines shaped like the ones RetroArch writes to its log during a launch, for `src/main/launchlog.test.ts`
and `src/main/launcherlog.test.ts` (M7-11). They are written here, not copied from a device, and hold no
player's paths: the folders and file names are made up. Each line's wording follows what RetroArch's
sources log (`video_shader_parse.c`, `shader_vulkan.cpp`, `slang_process.cpp`, `shader_glsl.c`), read
as spec only.

- `clean.log`: a shader applied and the game loaded, nothing to tell.
- `shader-missing.log`: a preset that is not there.
- `shader-failed-vulkan.log`: a slang shader that did not compile.
- `shader-failed-glsl.log`: a GLSL shader that did not compile, and a texture not found.
