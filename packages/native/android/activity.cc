// The app itself: one activity that starts Node on a thread of its own and hands it the game. There is no Java and no
// browser in it; what the headset wants of an app (resumed, focused, over) comes to the game through OpenXR.
#include <android/asset_manager_jni.h>
#include <android/input.h>
#include <android/looper.h>
#include <android/native_activity.h>
#include <pthread.h>
#include <jni.h>
#include <node.h>
#include <unistd.h>
#include <cstdlib>
#include <string>
#include <vector>
#include "../addon/common.h"

JavaVM* gVm = nullptr; jobject gActivity = nullptr; AAssetManager* gAssets = nullptr; std::string gFiles;
static bool started = false;

// The first script: it reads the game out of the package, with what V8 made of it last time beside it, so a second
// start compiles nothing.
static const char* kBoot = R"JS(
const vm = require('node:vm'), fs = require('node:fs');
const m = { exports: {} }; process.dlopen(m, 'libkangaroo.so'); globalThis.kcAddon = m.exports;
const source = Buffer.from(m.exports.readAsset('game.js')).toString('utf8'), at = process.env.KC_FILES + '/code-' + process.env.KC_BUILD;
let cachedData; try { cachedData = fs.readFileSync(at); } catch {}
const script = new vm.Script('(function (require, module, exports) {' + source + '\n})', { filename: 'game.js', cachedData });
if (!cachedData || script.cachedDataRejected) setTimeout(() => {
  try { for (const f of fs.readdirSync(process.env.KC_FILES)) if (f.startsWith('code-')) fs.unlinkSync(process.env.KC_FILES + '/' + f); fs.writeFileSync(at + '.new', script.createCachedData()); fs.renameSync(at + '.new', at); } catch (e) { m.exports.log('no code cache: ' + e); }
}, 30000).unref();
const module_ = { exports: {} }; script.runInThisContext()(require, module_, module_.exports);
)JS";

static void* run(void*) {
  JNIEnv* env = nullptr; gVm->AttachCurrentThread(&env, nullptr);
  pthread_setname_np(pthread_self(), "game");
  setenv("KC_FILES", gFiles.c_str(), 1); setenv("KC_CANVAS", "libkccanvas.so", 1); setenv("KC_BUILD", KC_BUILD, 1); setenv("KC_ONLINE_ORIGIN", KC_ONLINE_ORIGIN, 1);
  setenv("HOME", gFiles.c_str(), 1); setenv("TMPDIR", gFiles.c_str(), 1); if (chdir(gFiles.c_str())) LOG("no folder of its own");
  // Node wants its arguments in one piece of memory, one after another.
  const std::vector<std::string> args = {"node", "--max-old-space-size=1024", "--max-semi-space-size=32", "-e", kBoot};
  size_t size = 0; for (auto& a : args) size += a.size() + 1;
  char* block = (char*)malloc(size); std::vector<char*> argv; for (char* p = block; auto& a : args) { memcpy(p, a.c_str(), a.size() + 1); argv.push_back(p); p += a.size() + 1; }
  argv.push_back(nullptr);
  const int code = node::Start((int)args.size(), argv.data());
  LOG("the game ended (%d)", code); _exit(code);
}

extern "C" JNIEXPORT void ANativeActivity_onCreate(ANativeActivity* activity, void*, size_t) {
  // Shown again while still running: the game carries on, and OpenXR tells it that it is seen.
  if (started) return;
  started = true; gVm = activity->vm; gActivity = activity->env->NewGlobalRef(activity->clazz); gAssets = activity->assetManager; gFiles = activity->internalDataPath;
  activity->callbacks->onDestroy = [](ANativeActivity*) { LOG("closed"); _exit(0); };
  // Keys that reach the window (volume, a keyboard) are let through at once: left unanswered, the system calls the app stuck.
  activity->callbacks->onInputQueueCreated = [](ANativeActivity*, AInputQueue* queue) {
    AInputQueue_attachLooper(queue, ALooper_forThread(), 1, [](int, int, void* data) {
      auto* q = (AInputQueue*)data; AInputEvent* e = nullptr;
      while (AInputQueue_getEvent(q, &e) >= 0) if (!AInputQueue_preDispatchEvent(q, e)) AInputQueue_finishEvent(q, e, 0);
      return 1;
    }, queue);
  };
  activity->callbacks->onInputQueueDestroyed = [](ANativeActivity*, AInputQueue* queue) { AInputQueue_detachLooper(queue); };
  pthread_attr_t attr; pthread_attr_init(&attr); pthread_attr_setstacksize(&attr, 16 << 20);
  pthread_t thread; pthread_create(&thread, &attr, run, nullptr); pthread_detach(thread);
}
