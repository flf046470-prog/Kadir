// A made-up headset runtime (Quest's extension list and formats), strict about the order of calls.
#include <jni.h>
#include <EGL/egl.h>
#include <GLES3/gl32.h>
#define XR_USE_PLATFORM_ANDROID
#define XR_USE_GRAPHICS_API_OPENGL_ES
#include <openxr/openxr.h>
#include <openxr/openxr_platform.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cmath>
#include <ctime>
#include <unistd.h>
#include <string>
#include <vector>
extern "C" { extern int kcDraws; extern long kcTris; int kcAstc(); int kcShaders(); }
#define SAY(...) (fprintf(stderr,"XR "),fprintf(stderr,__VA_ARGS__),fputc('\n',stderr))
#define BAD(...) (fprintf(stderr,"XR WRONG "),fprintf(stderr,__VA_ARGS__),fputc('\n',stderr),XR_ERROR_CALL_ORDER_INVALID)
static std::vector<std::string> paths{""}; static int stage=0, frames=0, shown=0; static bool waited=false,begun=false,acquired=false,imageWaited=false; static uint32_t handles=100; static std::vector<XrSessionState> queue; static long lastDraws=0,lastTris=0; static int most=0; static long mostT=0; static bool attached=false;
static XrTime now(){timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec*1000000000ll+t.tv_nsec;}
#define H(T) (T)(uintptr_t)(++handles)
#define X extern "C" __attribute__((visibility("default"))) XrResult XRAPI_CALL
static const char* exts[]={"XR_KHR_opengl_es_enable","XR_KHR_android_create_instance","XR_EXT_local_floor","XR_EXT_hand_tracking","XR_FB_display_refresh_rate","XR_EXT_performance_settings","XR_FB_foveation","XR_FB_foveation_configuration","XR_FB_swapchain_update_state","XR_META_touch_controller_plus"};
X xrEnumerateInstanceExtensionProperties(const char*,uint32_t c,uint32_t*n,XrExtensionProperties*p){*n=10;for(uint32_t i=0;i<c&&i<10;i++)strcpy(p[i].extensionName,exts[i]);return XR_SUCCESS;}
X xrCreateInstance(const XrInstanceCreateInfo*i,XrInstance*o){auto*a=(const XrInstanceCreateInfoAndroidKHR*)i->next;if(!a||a->type!=XR_TYPE_INSTANCE_CREATE_INFO_ANDROID_KHR||!a->applicationVM||!a->applicationActivity)return BAD("instance without its activity"),XR_ERROR_INITIALIZATION_FAILED;SAY("instance: %s, %u extensions",i->applicationInfo.applicationName,i->enabledExtensionCount);*o=H(XrInstance);return XR_SUCCESS;}
X xrGetSystem(XrInstance,const XrSystemGetInfo*,XrSystemId*o){*o=1;return XR_SUCCESS;}
X xrGetSystemProperties(XrInstance,XrSystemId,XrSystemProperties*p){for(auto*n=(XrBaseOutStructure*)p->next;n;n=n->next)if(n->type==XR_TYPE_SYSTEM_HAND_TRACKING_PROPERTIES_EXT)((XrSystemHandTrackingPropertiesEXT*)n)->supportsHandTracking=XR_TRUE;return XR_SUCCESS;}
static bool needed=false;
X xrCreateSession(XrInstance,const XrSessionCreateInfo*i,XrSession*o){auto*g=(const XrGraphicsBindingOpenGLESAndroidKHR*)i->next;if(!needed)return BAD("graphics requirements not asked");if(!g||g->type!=XR_TYPE_GRAPHICS_BINDING_OPENGL_ES_ANDROID_KHR||!g->context||!g->config)return BAD("graphics binding"),XR_ERROR_GRAPHICS_DEVICE_INVALID;SAY("session");*o=H(XrSession);queue={XR_SESSION_STATE_IDLE,XR_SESSION_STATE_READY};stage=1;return XR_SUCCESS;}
X xrEnumerateReferenceSpaces(XrSession,uint32_t c,uint32_t*n,XrReferenceSpaceType*t){*n=4;if(c>=4){t[0]=XR_REFERENCE_SPACE_TYPE_VIEW;t[1]=XR_REFERENCE_SPACE_TYPE_LOCAL;t[2]=XR_REFERENCE_SPACE_TYPE_STAGE;t[3]=(XrReferenceSpaceType)1000426000;}return XR_SUCCESS;}
X xrCreateReferenceSpace(XrSession,const XrReferenceSpaceCreateInfo*i,XrSpace*o){SAY("floor: %d",i->referenceSpaceType);*o=H(XrSpace);return XR_SUCCESS;}
X xrCreateActionSet(XrInstance,const XrActionSetCreateInfo*,XrActionSet*o){*o=H(XrActionSet);return XR_SUCCESS;}
static std::vector<std::pair<XrAction,std::string>> acts;
static bool valid(const char*s,bool first){for(;*s;s++)if(!((*s>='a'&&*s<='z')||(*s>='0'&&*s<='9')||*s=='-'||*s=='_'||*s=='.'))return false;return true;}
X xrCreateAction(XrActionSet,const XrActionCreateInfo*i,XrAction*o){if(!valid(i->actionName,true))return XR_ERROR_PATH_FORMAT_INVALID;*o=H(XrAction);acts.push_back({*o,i->actionName});return XR_SUCCESS;}
X xrStringToPath(XrInstance,const char*s,XrPath*p){for(size_t i=1;i<paths.size();i++)if(paths[i]==s){*p=i;return XR_SUCCESS;}paths.push_back(s);*p=paths.size()-1;return XR_SUCCESS;}
X xrSuggestInteractionProfileBindings(XrInstance,const XrInteractionProfileSuggestedBinding*s){auto&p=paths[s->interactionProfile];if(attached)return BAD("bindings after attach");if(p.find("index")!=p.npos){return XR_ERROR_PATH_UNSUPPORTED;}
  // Quest: x/y only on the left, a/b only on the right (OpenXR 1.0 spec, oculus/touch_controller)
  for(uint32_t i=0;i<s->countSuggestedBindings;i++){auto&b=paths[s->suggestedBindings[i].binding];bool l=b.find("/left/")!=b.npos;auto in=b.substr(b.find("put/")+4);if(p.find("touch")!=p.npos){if((l&&(in[0]=='b'||(in[0]=='a'&&in[1]=='/')))||(!l&&(in[0]=='x'||in[0]=='y'))){SAY("bad binding %s",b.c_str());return XR_ERROR_PATH_UNSUPPORTED;}}}
  SAY("bindings: %s, %u",p.c_str(),s->countSuggestedBindings);return XR_SUCCESS;}
X xrAttachSessionActionSets(XrSession,const XrSessionActionSetsAttachInfo*){attached=true;return XR_SUCCESS;}
X xrCreateActionSpace(XrSession,const XrActionSpaceCreateInfo*,XrSpace*o){*o=H(XrSpace);return XR_SUCCESS;}
X xrEnumerateViewConfigurationViews(XrInstance,XrSystemId,XrViewConfigurationType,uint32_t c,uint32_t*n,XrViewConfigurationView*v){*n=2;for(uint32_t i=0;i<c&&i<2;i++){v[i].recommendedImageRectWidth=getenv("KC_EYE")?atoi(getenv("KC_EYE")):1680;v[i].recommendedImageRectHeight=getenv("KC_EYE")?atoi(getenv("KC_EYE")):1760;v[i].recommendedSwapchainSampleCount=1;}return XR_SUCCESS;}
X xrEnumerateSwapchainFormats(XrSession,uint32_t c,uint32_t*n,int64_t*f){*n=2;if(c>=2){f[0]=GL_SRGB8_ALPHA8;f[1]=GL_RGBA8;}return XR_SUCCESS;}
X xrCreateSwapchain(XrSession,const XrSwapchainCreateInfo*i,XrSwapchain*o){SAY("swapchain %ux%u format %llx",i->width,i->height,(long long)i->format);*o=H(XrSwapchain);return XR_SUCCESS;}
X xrEnumerateSwapchainImages(XrSwapchain,uint32_t c,uint32_t*n,XrSwapchainImageBaseHeader*b){*n=3;auto*g=(XrSwapchainImageOpenGLESKHR*)b;for(uint32_t i=0;i<c&&i<3;i++)g[i].image=9000+i;return XR_SUCCESS;}
X xrPollEvent(XrInstance,XrEventDataBuffer*e){if(queue.empty())return XR_EVENT_UNAVAILABLE;auto*s=(XrEventDataSessionStateChanged*)e;s->type=XR_TYPE_EVENT_DATA_SESSION_STATE_CHANGED;s->state=queue.front();queue.erase(queue.begin());return XR_SUCCESS;}
X xrBeginSession(XrSession,const XrSessionBeginInfo*){stage=2;SAY("session begun");queue={XR_SESSION_STATE_SYNCHRONIZED,XR_SESSION_STATE_VISIBLE,XR_SESSION_STATE_FOCUSED};return XR_SUCCESS;}
X xrEndSession(XrSession){SAY("session ended");queue={XR_SESSION_STATE_IDLE,XR_SESSION_STATE_EXITING};return XR_SUCCESS;}
X xrRequestExitSession(XrSession){queue={XR_SESSION_STATE_VISIBLE,XR_SESSION_STATE_SYNCHRONIZED,XR_SESSION_STATE_STOPPING};return XR_SUCCESS;}
X xrWaitFrame(XrSession,const XrFrameWaitInfo*,XrFrameState*f){if(stage!=2)return BAD("frame before begin");static XrTime last=0;XrTime t=now();if(t-last<11111111)usleep((11111111-(t-last))/1000);last=now();waited=true;f->predictedDisplayTime=now()+30000000;f->predictedDisplayPeriod=11111111;f->shouldRender=XR_TRUE;return XR_SUCCESS;}
X xrBeginFrame(XrSession,const XrFrameBeginInfo*){if(!waited)BAD("begin without wait");if(begun)BAD("begin twice");waited=false;begun=true;kcDraws=0;kcTris=0;return XR_SUCCESS;}
static XrPosef P(float x,float y,float z){return {{0,0,0,1},{x,y,z}};}
X xrLocateViews(XrSession,const XrViewLocateInfo*,XrViewState*s,uint32_t,uint32_t*n,XrView*v){*n=2;s->viewStateFlags=15;for(int i=0;i<2;i++){v[i].pose=P(i?.032f:-.032f,1.65f,0);v[i].fov=i?XrFovf{-.7f,.9f,.8f,-.85f}:XrFovf{-.9f,.7f,.8f,-.85f};}return XR_SUCCESS;}
X xrSyncActions(XrSession,const XrActionsSyncInfo*){if(!attached)return BAD("sync before attach");return XR_SUCCESS;}
X xrLocateSpace(XrSpace s,XrSpace,XrTime,XrSpaceLocation*l){l->locationFlags=15;l->pose=P(.2f,1.3f,-.35f);return XR_SUCCESS;}
X xrGetActionStateFloat(XrSession,const XrActionStateGetInfo*,XrActionStateFloat*s){s->isActive=XR_TRUE;s->currentState=0;return XR_SUCCESS;}
X xrGetActionStateBoolean(XrSession,const XrActionStateGetInfo*,XrActionStateBoolean*s){s->isActive=XR_TRUE;s->currentState=XR_FALSE;return XR_SUCCESS;}
X xrGetActionStateVector2f(XrSession,const XrActionStateGetInfo*,XrActionStateVector2f*s){s->isActive=XR_TRUE;s->currentState={0,0};return XR_SUCCESS;}
X xrGetActionStatePose(XrSession,const XrActionStateGetInfo*,XrActionStatePose*s){s->isActive=XR_TRUE;return XR_SUCCESS;}
X xrAcquireSwapchainImage(XrSwapchain,const XrSwapchainImageAcquireInfo*,uint32_t*i){if(acquired)BAD("acquire twice");acquired=true;*i=shown%3;return XR_SUCCESS;}
X xrWaitSwapchainImage(XrSwapchain,const XrSwapchainImageWaitInfo*){imageWaited=true;return XR_SUCCESS;}
X xrReleaseSwapchainImage(XrSwapchain,const XrSwapchainImageReleaseInfo*){if(!acquired||!imageWaited)BAD("release");acquired=imageWaited=false;return XR_SUCCESS;}
X xrEndFrame(XrSession,const XrFrameEndInfo*e){if(!begun)BAD("end without begin");if(acquired)BAD("image still held");begun=false;frames++;if(e->layerCount){shown++;auto*l=(const XrCompositionLayerProjection*)e->layers[0];if(l->viewCount!=2||!l->space)BAD("layer");}if(kcDraws>most)most=kcDraws;if(kcTris>mostT)mostT=kcTris;static XrTime t0=now();if(now()-t0>10000000000ll){t0=now();SAY("%d frames, %d shown; last %d draws %ld triangles; most %d, %ld; %d squeezed, %d shaders",frames,shown,kcDraws,kcTris,most,mostT,kcAstc(),kcShaders());}return XR_SUCCESS;}
X xrApplyHapticFeedback(XrSession,const XrHapticActionInfo*,const XrHapticBaseHeader*){return XR_SUCCESS;}
X xrResultToString(XrInstance,XrResult r,char*o){sprintf(o,"result %d",(int)r);return XR_SUCCESS;}
static XrResult XRAPI_CALL init(const XrLoaderInitInfoBaseHeaderKHR*i){auto*a=(const XrLoaderInitInfoAndroidKHR*)i;SAY("loader started: %s",a->applicationVM&&a->applicationContext?"with vm and activity":"WRONG");return XR_SUCCESS;}
static XrResult XRAPI_CALL req(XrInstance,XrSystemId,XrGraphicsRequirementsOpenGLESKHR*r){needed=true;r->minApiVersionSupported=XR_MAKE_VERSION(3,0,0);r->maxApiVersionSupported=XR_MAKE_VERSION(3,2,0);return XR_SUCCESS;}
static XrResult XRAPI_CALL mkTracker(XrSession,const XrHandTrackerCreateInfoEXT*,XrHandTrackerEXT*o){*o=H(XrHandTrackerEXT);return XR_SUCCESS;}
static XrResult XRAPI_CALL joints(XrHandTrackerEXT,const XrHandJointsLocateInfoEXT*,XrHandJointLocationsEXT*l){l->isActive=XR_FALSE;return XR_SUCCESS;}
static XrResult XRAPI_CALL rates(XrSession,uint32_t c,uint32_t*n,float*f){static float r[]={72,80,90,120};*n=4;for(uint32_t i=0;i<c&&i<4;i++)f[i]=r[i];return XR_SUCCESS;}
static float rate=72; static XrResult XRAPI_CALL getr(XrSession,float*f){*f=rate;return XR_SUCCESS;} static XrResult XRAPI_CALL setr(XrSession,float f){SAY("rate %g",f);rate=f;return XR_SUCCESS;}
static XrResult XRAPI_CALL perf(XrSession,XrPerfSettingsDomainEXT d,XrPerfSettingsLevelEXT l){SAY("performance %d %d",d,l);return XR_SUCCESS;}
static XrResult XRAPI_CALL mkFov(XrSession,const XrFoveationProfileCreateInfoFB*i,XrFoveationProfileFB*o){SAY("foveation level %d",((const XrFoveationLevelProfileCreateInfoFB*)i->next)->level);*o=H(XrFoveationProfileFB);return XR_SUCCESS;}
static XrResult XRAPI_CALL upd(XrSwapchain,const XrSwapchainStateBaseHeaderFB*){return XR_SUCCESS;} static XrResult XRAPI_CALL drop(XrFoveationProfileFB){return XR_SUCCESS;}
X xrGetInstanceProcAddr(XrInstance,const char*n,PFN_xrVoidFunction*f){
#define G(s,p) if(!strcmp(n,s)){*f=(PFN_xrVoidFunction)p;return XR_SUCCESS;}
G("xrInitializeLoaderKHR",init)G("xrGetOpenGLESGraphicsRequirementsKHR",req)G("xrCreateHandTrackerEXT",mkTracker)G("xrLocateHandJointsEXT",joints)G("xrEnumerateDisplayRefreshRatesFB",rates)G("xrGetDisplayRefreshRateFB",getr)G("xrRequestDisplayRefreshRateFB",setr)G("xrPerfSettingsSetPerformanceLevelEXT",perf)G("xrCreateFoveationProfileFB",mkFov)G("xrUpdateSwapchainFB",upd)G("xrDestroyFoveationProfileFB",drop)
SAY("asked for unknown %s",n);*f=nullptr;return XR_ERROR_FUNCTION_UNSUPPORTED;}
