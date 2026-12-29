// What the phone side of a headset gives: the game's own files, and where to keep things.
#include "common.h"
#ifdef __ANDROID__
#include <android/asset_manager.h>
#include <jni.h>
extern AAssetManager* gAssets; extern std::string gFiles;
#endif
#define FN(name) static napi_value name(napi_env env, napi_callback_info info)

FN(readAsset) {
#ifdef __ANDROID__
  ARGS(1); Str p(env, a[0]); AAsset* f = AAssetManager_open(gAssets, p.p, AASSET_MODE_BUFFER);
  if (!f) return nullptr;
  const size_t n = AAsset_getLength64(f); void* d; napi_value ab; napi_create_arraybuffer(env, n, &d, &ab); size_t at = 0;
  while (at < n) { const int got = AAsset_read(f, (char*)d + at, n - at); if (got <= 0) break; at += got; }
  AAsset_close(f); return ab;
#else
  return nullptr;
#endif
}
FN(log) { ARGS(1); Str s(env, a[0]); for (size_t i = 0; i < s.s.size(); i += 900) LOG("%s", s.s.substr(i, 900).c_str()); return nullptr; }

void registerSystem(napi_env env, napi_value exports) {
  static const Fn all[] = {{"readAsset", readAsset}, {"log", log}};
  defineAll(env, exports, all, 2);
#ifdef __ANDROID__
  put(env, exports, "files", mks(env, gFiles.c_str())); put(env, exports, "android", mkb(env, true));
#endif
}
NAPI_MODULE_INIT() { registerGl(env, exports); registerXr(env, exports); registerAudio(env, exports); registerSystem(env, exports); return exports; }
