// Stands where Android's own launcher stands: opens the app's library and calls its entry, as the system does.
#include <android/native_activity.h>
#include <dlfcn.h>
#include <unistd.h>
#include <cstdio>
#include <cstdlib>
static jint attach(JavaVM*,JNIEnv**e,void*){static JNIEnv env{};*e=&env;return 0;}
static jobject ref(JNIEnv*,jobject o){return o;}
int main(){
  static JNIInvokeInterface vi{}; vi.AttachCurrentThread=attach; static JavaVM vm; vm.functions=&vi;
  static JNINativeInterface ni{}; ni.NewGlobalRef=ref; static JNIEnv env; env.functions=&ni;
  void* h=dlopen("libkangaroo.so",RTLD_NOW); if(!h){fprintf(stderr,"HOST dlopen: %s\n",dlerror());return 1;}
  auto f=(ANativeActivity_createFunc*)dlsym(h,"ANativeActivity_onCreate"); if(!f){fprintf(stderr,"HOST no entry\n");return 1;}
  static ANativeActivityCallbacks cb{}; static ANativeActivity a{}; a.callbacks=&cb; a.vm=&vm; a.env=&env; a.clazz=(jobject)&a; a.internalDataPath=getenv("KC_DATA"); a.sdkVersion=32; a.assetManager=(AAssetManager*)&a;
  fprintf(stderr,"HOST entry found, starting\n"); f(&a,nullptr,0); for(;;) sleep(1000);
}
