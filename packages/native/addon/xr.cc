// The headset, through OpenXR: a frame at a time, handed to the game as one block of numbers (host/webxr.mjs reads it).
#include "common.h"
#include <EGL/egl.h>
#include <GLES3/gl32.h>
#include <GLES2/gl2ext.h>
#ifdef __ANDROID__
#include <jni.h>
#define XR_USE_PLATFORM_ANDROID
#define XR_USE_GRAPHICS_API_OPENGL_ES
extern JavaVM* gVm; extern jobject gActivity;
#else
#define XR_USE_PLATFORM_EGL
#define XR_USE_GRAPHICS_API_OPENGL_ES
#endif
#include <openxr/openxr.h>
#include <openxr/openxr_platform.h>
#include <cmath>
#include <algorithm>

extern EGLDisplay gDisplay; extern EGLConfig gConfig; extern EGLContext gContext;

namespace {
XrInstance instance = XR_NULL_HANDLE; XrSystemId systemId = XR_NULL_SYSTEM_ID; XrSession session = XR_NULL_HANDLE;
XrSessionState state = XR_SESSION_STATE_UNKNOWN; XrSpace floorSpace = XR_NULL_HANDLE; bool running = false, leaving = false;
float floorDrop = 0;  // where the runtime only knows a space at eye height
XrSwapchain chain = XR_NULL_HANDLE; std::vector<XrSwapchainImageOpenGLESKHR> images; std::vector<GLuint> fbos; GLuint depth = 0;
int32_t eyeW = 0, eyeH = 0; int samples = 1; XrFrameState frame{XR_TYPE_FRAME_STATE}; XrView views[2] = {{XR_TYPE_VIEW}, {XR_TYPE_VIEW}}; bool posed = false; uint32_t image = 0;
bool hasHands = false, hasRate = false, hasFoveation = false, hasPerf = false;
PFNGLFRAMEBUFFERTEXTURE2DMULTISAMPLEEXTPROC attachMs = nullptr; PFNGLRENDERBUFFERSTORAGEMULTISAMPLEEXTPROC storageMs = nullptr;
XrActionSet actions = XR_NULL_HANDLE; XrPath hand[2];
enum { TRIGGER, SQUEEZE, STICK, STICK_CLICK, LOW, HIGH, TRIGGER_TOUCH, STICK_TOUCH, LOW_TOUCH, HIGH_TOUCH, GRIP, AIM, HAPTIC, ACTIONS };
XrAction action[ACTIONS]; XrSpace grip[2], aim[2];
XrHandTrackerEXT tracker[2] = {XR_NULL_HANDLE, XR_NULL_HANDLE};
PFN_xrLocateHandJointsEXT locateJoints = nullptr; PFN_xrRequestDisplayRefreshRateFB askRate = nullptr; PFN_xrGetDisplayRefreshRateFB getRate = nullptr; PFN_xrEnumerateDisplayRefreshRatesFB listRates = nullptr;
std::string fault;

bool ok(XrResult r, const char* what) {
  if (XR_SUCCEEDED(r)) return true;
  char name[XR_MAX_RESULT_STRING_SIZE] = ""; if (instance) xrResultToString(instance, r, name);
  fault = std::string(what) + ": " + (name[0] ? name : std::to_string((int)r)); LOG("%s", fault.c_str()); return false;
}
template <class T> void get(const char* name, T& out) { xrGetInstanceProcAddr(instance, name, (PFN_xrVoidFunction*)&out); }
XrPath path(const char* s) { XrPath p = XR_NULL_PATH; xrStringToPath(instance, s, &p); return p; }

bool createInstance() {
#ifdef __ANDROID__
  PFN_xrInitializeLoaderKHR init = nullptr;
  xrGetInstanceProcAddr(XR_NULL_HANDLE, "xrInitializeLoaderKHR", (PFN_xrVoidFunction*)&init);
  XrLoaderInitInfoAndroidKHR where{XR_TYPE_LOADER_INIT_INFO_ANDROID_KHR}; where.applicationVM = gVm; where.applicationContext = gActivity;
  if (init) init((const XrLoaderInitInfoBaseHeaderKHR*)&where);
#endif
  uint32_t n = 0; xrEnumerateInstanceExtensionProperties(nullptr, 0, &n, nullptr);
  std::vector<XrExtensionProperties> all(n, {XR_TYPE_EXTENSION_PROPERTIES}); xrEnumerateInstanceExtensionProperties(nullptr, n, &n, all.data());
  auto has = [&](const char* e) { return std::any_of(all.begin(), all.end(), [&](auto& x) { return !strcmp(x.extensionName, e); }); };
  std::vector<const char*> on;
#ifdef __ANDROID__
  on = {XR_KHR_OPENGL_ES_ENABLE_EXTENSION_NAME, XR_KHR_ANDROID_CREATE_INSTANCE_EXTENSION_NAME};
#else
  on = {XR_KHR_OPENGL_ES_ENABLE_EXTENSION_NAME, "XR_MNDX_egl_enable"};
#endif
  auto maybe = [&](const char* e) { if (!has(e)) return false; on.push_back(e); return true; };
  const bool local = maybe("XR_EXT_local_floor"); (void)local;
  hasHands = maybe(XR_EXT_HAND_TRACKING_EXTENSION_NAME); hasRate = maybe(XR_FB_DISPLAY_REFRESH_RATE_EXTENSION_NAME); hasPerf = maybe(XR_EXT_PERFORMANCE_SETTINGS_EXTENSION_NAME);
  hasFoveation = has(XR_FB_FOVEATION_EXTENSION_NAME) && has(XR_FB_FOVEATION_CONFIGURATION_EXTENSION_NAME) && has(XR_FB_SWAPCHAIN_UPDATE_STATE_EXTENSION_NAME) && maybe(XR_FB_FOVEATION_EXTENSION_NAME) && maybe(XR_FB_FOVEATION_CONFIGURATION_EXTENSION_NAME) && maybe(XR_FB_SWAPCHAIN_UPDATE_STATE_EXTENSION_NAME);
  maybe("XR_META_touch_controller_plus");
  XrInstanceCreateInfo info{XR_TYPE_INSTANCE_CREATE_INFO}; strcpy(info.applicationInfo.applicationName, "Kangaroo Chase"); strcpy(info.applicationInfo.engineName, "kangaroo");
  info.applicationInfo.applicationVersion = 1; info.applicationInfo.apiVersion = XR_MAKE_VERSION(1, 0, 34); info.enabledExtensionCount = on.size(); info.enabledExtensionNames = on.data();
#ifdef __ANDROID__
  XrInstanceCreateInfoAndroidKHR android{XR_TYPE_INSTANCE_CREATE_INFO_ANDROID_KHR}; android.applicationVM = gVm; android.applicationActivity = gActivity; info.next = &android;
#endif
  return ok(xrCreateInstance(&info, &instance), "xrCreateInstance");
}

void bind(const char* profile, std::vector<std::pair<int, const char*>> to) {
  std::vector<XrActionSuggestedBinding> b; for (auto& [a, p] : to) b.push_back({action[a], path(p)});
  XrInteractionProfileSuggestedBinding s{XR_TYPE_INTERACTION_PROFILE_SUGGESTED_BINDING}; s.interactionProfile = path(profile); s.suggestedBindings = b.data(); s.countSuggestedBindings = b.size();
  XrResult r = xrSuggestInteractionProfileBindings(instance, &s); if (XR_FAILED(r)) LOG("no bindings for %s (%d)", profile, r);
}
#define L "/user/hand/left/"
#define R "/user/hand/right/"
bool createActions() {
  hand[0] = path("/user/hand/left"); hand[1] = path("/user/hand/right");
  XrActionSetCreateInfo set{XR_TYPE_ACTION_SET_CREATE_INFO}; strcpy(set.actionSetName, "play"); strcpy(set.localizedActionSetName, "Play");
  if (!ok(xrCreateActionSet(instance, &set, &actions), "xrCreateActionSet")) return false;
  const struct { const char* name; XrActionType type; } all[ACTIONS] = {
    {"trigger", XR_ACTION_TYPE_FLOAT_INPUT}, {"squeeze", XR_ACTION_TYPE_FLOAT_INPUT}, {"stick", XR_ACTION_TYPE_VECTOR2F_INPUT}, {"stick_click", XR_ACTION_TYPE_BOOLEAN_INPUT}, {"low", XR_ACTION_TYPE_BOOLEAN_INPUT}, {"high", XR_ACTION_TYPE_BOOLEAN_INPUT},
    {"trigger_touch", XR_ACTION_TYPE_BOOLEAN_INPUT}, {"stick_touch", XR_ACTION_TYPE_BOOLEAN_INPUT}, {"low_touch", XR_ACTION_TYPE_BOOLEAN_INPUT}, {"high_touch", XR_ACTION_TYPE_BOOLEAN_INPUT}, {"grip", XR_ACTION_TYPE_POSE_INPUT}, {"aim", XR_ACTION_TYPE_POSE_INPUT}, {"haptic", XR_ACTION_TYPE_VIBRATION_OUTPUT}};
  for (int i = 0; i < ACTIONS; i++) {
    XrActionCreateInfo c{XR_TYPE_ACTION_CREATE_INFO}; c.actionType = all[i].type; strcpy(c.actionName, all[i].name); strcpy(c.localizedActionName, all[i].name); c.countSubactionPaths = 2; c.subactionPaths = hand;
    if (!ok(xrCreateAction(actions, &c, &action[i]), "xrCreateAction")) return false;
  }
  for (const char* touch : {"/interaction_profiles/oculus/touch_controller", "/interaction_profiles/meta/touch_controller_plus"})
    bind(touch, {{TRIGGER, L "input/trigger/value"}, {TRIGGER, R "input/trigger/value"}, {SQUEEZE, L "input/squeeze/value"}, {SQUEEZE, R "input/squeeze/value"}, {STICK, L "input/thumbstick"}, {STICK, R "input/thumbstick"}, {STICK_CLICK, L "input/thumbstick/click"}, {STICK_CLICK, R "input/thumbstick/click"},
      {LOW, L "input/x/click"}, {LOW, R "input/a/click"}, {HIGH, L "input/y/click"}, {HIGH, R "input/b/click"}, {TRIGGER_TOUCH, L "input/trigger/touch"}, {TRIGGER_TOUCH, R "input/trigger/touch"}, {STICK_TOUCH, L "input/thumbstick/touch"}, {STICK_TOUCH, R "input/thumbstick/touch"},
      {LOW_TOUCH, L "input/x/touch"}, {LOW_TOUCH, R "input/a/touch"}, {HIGH_TOUCH, L "input/y/touch"}, {HIGH_TOUCH, R "input/b/touch"}, {GRIP, L "input/grip/pose"}, {GRIP, R "input/grip/pose"}, {AIM, L "input/aim/pose"}, {AIM, R "input/aim/pose"}, {HAPTIC, L "output/haptic"}, {HAPTIC, R "output/haptic"}});
  bind("/interaction_profiles/valve/index_controller", {{TRIGGER, L "input/trigger/value"}, {TRIGGER, R "input/trigger/value"}, {SQUEEZE, L "input/squeeze/value"}, {SQUEEZE, R "input/squeeze/value"}, {STICK, L "input/thumbstick"}, {STICK, R "input/thumbstick"}, {STICK_CLICK, L "input/thumbstick/click"}, {STICK_CLICK, R "input/thumbstick/click"},
    {LOW, L "input/a/click"}, {LOW, R "input/a/click"}, {HIGH, L "input/b/click"}, {HIGH, R "input/b/click"}, {GRIP, L "input/grip/pose"}, {GRIP, R "input/grip/pose"}, {AIM, L "input/aim/pose"}, {AIM, R "input/aim/pose"}, {HAPTIC, L "output/haptic"}, {HAPTIC, R "output/haptic"}});
  bind("/interaction_profiles/khr/simple_controller", {{TRIGGER, L "input/select/click"}, {TRIGGER, R "input/select/click"}, {HIGH, L "input/menu/click"}, {HIGH, R "input/menu/click"}, {GRIP, L "input/grip/pose"}, {GRIP, R "input/grip/pose"}, {AIM, L "input/aim/pose"}, {AIM, R "input/aim/pose"}, {HAPTIC, L "output/haptic"}, {HAPTIC, R "output/haptic"}});
  XrSessionActionSetsAttachInfo at{XR_TYPE_SESSION_ACTION_SETS_ATTACH_INFO}; at.countActionSets = 1; at.actionSets = &actions;
  if (!ok(xrAttachSessionActionSets(session, &at), "xrAttachSessionActionSets")) return false;
  for (int h = 0; h < 2; h++) for (int k = 0; k < 2; k++) {
    XrActionSpaceCreateInfo s{XR_TYPE_ACTION_SPACE_CREATE_INFO}; s.action = action[k ? AIM : GRIP]; s.subactionPath = hand[h]; s.poseInActionSpace.orientation.w = 1; ok(xrCreateActionSpace(session, &s, k ? &aim[h] : &grip[h]), "xrCreateActionSpace");
  }
  return true;
}

bool createSession() {
  PFN_xrGetOpenGLESGraphicsRequirementsKHR need = nullptr; get("xrGetOpenGLESGraphicsRequirementsKHR", need);
  XrGraphicsRequirementsOpenGLESKHR req{XR_TYPE_GRAPHICS_REQUIREMENTS_OPENGL_ES_KHR}; if (need) need(instance, systemId, &req);
#ifdef __ANDROID__
  XrGraphicsBindingOpenGLESAndroidKHR gfx{XR_TYPE_GRAPHICS_BINDING_OPENGL_ES_ANDROID_KHR}; 
#else
  XrGraphicsBindingEGLMNDX gfx{XR_TYPE_GRAPHICS_BINDING_EGL_MNDX}; gfx.getProcAddress = eglGetProcAddress;
#endif
  gfx.display = gDisplay; gfx.config = gConfig; gfx.context = gContext;
  XrSessionCreateInfo c{XR_TYPE_SESSION_CREATE_INFO}; c.next = &gfx; c.systemId = systemId;
  return ok(xrCreateSession(instance, &c, &session), "xrCreateSession");
}

void createFloor() {
  uint32_t n = 0; xrEnumerateReferenceSpaces(session, 0, &n, nullptr); std::vector<XrReferenceSpaceType> t(n); xrEnumerateReferenceSpaces(session, n, &n, t.data());
  auto has = [&](int x) { return std::find(t.begin(), t.end(), (XrReferenceSpaceType)x) != t.end(); };
  XrReferenceSpaceCreateInfo c{XR_TYPE_REFERENCE_SPACE_CREATE_INFO}; c.poseInReferenceSpace.orientation.w = 1;
  c.referenceSpaceType = has(1000426000) ? (XrReferenceSpaceType)1000426000 : has(XR_REFERENCE_SPACE_TYPE_STAGE) ? XR_REFERENCE_SPACE_TYPE_STAGE : XR_REFERENCE_SPACE_TYPE_LOCAL;
  if (c.referenceSpaceType == XR_REFERENCE_SPACE_TYPE_LOCAL) floorDrop = 1.6f;
  ok(xrCreateReferenceSpace(session, &c, &floorSpace), "xrCreateReferenceSpace");
}

void foveate(int level) {
  if (!hasFoveation || !chain) return;
  PFN_xrCreateFoveationProfileFB make = nullptr; PFN_xrUpdateSwapchainFB update = nullptr; PFN_xrDestroyFoveationProfileFB drop = nullptr; get("xrCreateFoveationProfileFB", make); get("xrUpdateSwapchainFB", update); get("xrDestroyFoveationProfileFB", drop);
  XrFoveationLevelProfileCreateInfoFB l{XR_TYPE_FOVEATION_LEVEL_PROFILE_CREATE_INFO_FB}; l.level = (XrFoveationLevelFB)std::max(0, std::min(3, level));
  XrFoveationProfileCreateInfoFB pc{XR_TYPE_FOVEATION_PROFILE_CREATE_INFO_FB}; pc.next = &l; XrFoveationProfileFB profile = XR_NULL_HANDLE;
  if (make && update && ok(make(session, &pc, &profile), "xrCreateFoveationProfileFB")) { XrSwapchainStateFoveationFB st{XR_TYPE_SWAPCHAIN_STATE_FOVEATION_FB}; st.profile = profile; ok(update(chain, (XrSwapchainStateBaseHeaderFB*)&st), "xrUpdateSwapchainFB"); drop(profile); }
}

bool createChain(float scale, int wantSamples) {
  uint32_t n = 0; XrViewConfigurationView v[2] = {{XR_TYPE_VIEW_CONFIGURATION_VIEW}, {XR_TYPE_VIEW_CONFIGURATION_VIEW}};
  if (!ok(xrEnumerateViewConfigurationViews(instance, systemId, XR_VIEW_CONFIGURATION_TYPE_PRIMARY_STEREO, 2, &n, v), "xrEnumerateViewConfigurationViews")) return false;
  eyeW = std::max(32, (int)(v[0].recommendedImageRectWidth * scale) & ~3); eyeH = std::max(32, (int)(v[0].recommendedImageRectHeight * scale) & ~3);
#ifndef __ANDROID__
  if (const char* e = getenv("KC_EYES")) sscanf(e, "%dx%d", &eyeW, &eyeH);  // a simulated headset's own are 128 across
#endif
  xrEnumerateSwapchainFormats(session, 0, &n, nullptr); std::vector<int64_t> f(n); xrEnumerateSwapchainFormats(session, n, &n, f.data());
  const int64_t format = std::find(f.begin(), f.end(), (int64_t)GL_SRGB8_ALPHA8) != f.end() ? GL_SRGB8_ALPHA8 : f[0];
  XrSwapchainCreateInfo c{XR_TYPE_SWAPCHAIN_CREATE_INFO}; c.usageFlags = XR_SWAPCHAIN_USAGE_COLOR_ATTACHMENT_BIT | XR_SWAPCHAIN_USAGE_SAMPLED_BIT; c.format = format; c.sampleCount = 1; c.width = eyeW * 2; c.height = eyeH; c.faceCount = c.arraySize = c.mipCount = 1;
  XrSwapchainCreateInfoFoveationFB fov{XR_TYPE_SWAPCHAIN_CREATE_INFO_FOVEATION_FB}; fov.flags = XR_SWAPCHAIN_CREATE_FOVEATION_SCALED_BIN_BIT_FB;
  if (hasFoveation) c.next = &fov;
  if (!ok(xrCreateSwapchain(session, &c, &chain), "xrCreateSwapchain")) return false;
  xrEnumerateSwapchainImages(chain, 0, &n, nullptr); images.assign(n, {XR_TYPE_SWAPCHAIN_IMAGE_OPENGL_ES_KHR}); xrEnumerateSwapchainImages(chain, n, &n, (XrSwapchainImageBaseHeader*)images.data());
  // Smooth edges on the chip's own tiles, where it can: nothing leaves them but the finished picture.
  const char* ext = (const char*)glGetString(GL_EXTENSIONS);
  if (wantSamples > 1 && ext && strstr(ext, "GL_EXT_multisampled_render_to_texture")) { attachMs = (PFNGLFRAMEBUFFERTEXTURE2DMULTISAMPLEEXTPROC)eglGetProcAddress("glFramebufferTexture2DMultisampleEXT"); storageMs = (PFNGLRENDERBUFFERSTORAGEMULTISAMPLEEXTPROC)eglGetProcAddress("glRenderbufferStorageMultisampleEXT"); }
  GLint most = 1; glGetIntegerv(GL_MAX_SAMPLES, &most); samples = attachMs && storageMs ? std::min(wantSamples, most) : 1;
  GLint was = 0, wasR = 0; glGetIntegerv(GL_FRAMEBUFFER_BINDING, &was); glGetIntegerv(GL_RENDERBUFFER_BINDING, &wasR);
  glGenRenderbuffers(1, &depth); glBindRenderbuffer(GL_RENDERBUFFER, depth);
  if (samples > 1) storageMs(GL_RENDERBUFFER, samples, GL_DEPTH24_STENCIL8, eyeW * 2, eyeH); else glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH24_STENCIL8, eyeW * 2, eyeH);
#ifndef __ANDROID__
  // Software drivers here cannot share the runtime's pictures with this process, which then have no size. A check still
  // has to have something to draw into and read back, so it gets one of its own; the runtime shows nobody anything.
  for (auto& i : images) {
    GLint w = 0, bound = 0; glGetIntegerv(GL_TEXTURE_BINDING_2D, &bound); glBindTexture(GL_TEXTURE_2D, i.image); glGetTexLevelParameteriv(GL_TEXTURE_2D, 0, GL_TEXTURE_WIDTH, &w);
    if (!w) { glGenTextures(1, &i.image); glBindTexture(GL_TEXTURE_2D, i.image); glTexStorage2D(GL_TEXTURE_2D, 1, GL_SRGB8_ALPHA8, eyeW * 2, eyeH); }
    glBindTexture(GL_TEXTURE_2D, bound);
  }
#endif
  fbos.resize(images.size()); glGenFramebuffers(fbos.size(), fbos.data());
  for (size_t i = 0; i < images.size(); i++) {
    glBindFramebuffer(GL_FRAMEBUFFER, fbos[i]);
    if (samples > 1) attachMs(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, images[i].image, 0, samples); else glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, images[i].image, 0);
    glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_STENCIL_ATTACHMENT, GL_RENDERBUFFER, depth);
    const GLenum st = glCheckFramebufferStatus(GL_FRAMEBUFFER); if (st != GL_FRAMEBUFFER_COMPLETE) { fault = "eye buffer incomplete " + std::to_string(st); LOG("%s", fault.c_str()); return false; }
  }
  glBindFramebuffer(GL_FRAMEBUFFER, was); glBindRenderbuffer(GL_RENDERBUFFER, wasR);
  LOG("eyes %dx%d, %d samples, %zu images", eyeW, eyeH, samples, images.size());
  return true;
}

void events() {
  XrEventDataBuffer e{XR_TYPE_EVENT_DATA_BUFFER};
  while (xrPollEvent(instance, &e) == XR_SUCCESS) {
    if (e.type == XR_TYPE_EVENT_DATA_SESSION_STATE_CHANGED) {
      state = ((XrEventDataSessionStateChanged*)&e)->state;
      LOG("session state %d", state);
      if (state == XR_SESSION_STATE_READY) { XrSessionBeginInfo b{XR_TYPE_SESSION_BEGIN_INFO}; b.primaryViewConfigurationType = XR_VIEW_CONFIGURATION_TYPE_PRIMARY_STEREO; running = ok(xrBeginSession(session, &b), "xrBeginSession"); }
      else if (state == XR_SESSION_STATE_STOPPING) { running = false; xrEndSession(session); }
      else if (state == XR_SESSION_STATE_EXITING || state == XR_SESSION_STATE_LOSS_PENDING) { running = false; leaving = true; }
    } else if (e.type == XR_TYPE_EVENT_DATA_INSTANCE_LOSS_PENDING) leaving = true;
    e = {XR_TYPE_EVENT_DATA_BUFFER};
  }
}

double* writePose(double* o, const XrPosef& p) { o[0] = p.position.x; o[1] = p.position.y + floorDrop; o[2] = p.position.z; o[3] = p.orientation.x; o[4] = p.orientation.y; o[5] = p.orientation.z; o[6] = p.orientation.w; return o + 7; }
bool good(XrSpaceLocationFlags f) { return (f & XR_SPACE_LOCATION_ORIENTATION_VALID_BIT) && (f & XR_SPACE_LOCATION_POSITION_VALID_BIT); }
float axis(int a, int h) { XrActionStateGetInfo g{XR_TYPE_ACTION_STATE_GET_INFO}; g.action = action[a]; g.subactionPath = hand[h]; XrActionStateFloat s{XR_TYPE_ACTION_STATE_FLOAT}; xrGetActionStateFloat(session, &g, &s); return s.isActive ? s.currentState : 0; }
bool press(int a, int h) { XrActionStateGetInfo g{XR_TYPE_ACTION_STATE_GET_INFO}; g.action = action[a]; g.subactionPath = hand[h]; XrActionStateBoolean s{XR_TYPE_ACTION_STATE_BOOLEAN}; xrGetActionStateBoolean(session, &g, &s); return s.isActive && s.currentState; }
}  // namespace

#define FN(name) static napi_value name(napi_env env, napi_callback_info info)

// start(display rate wanted, or 0) → what went wrong, or nothing
FN(start) {
  ARGS(1); napi_value o; napi_create_object(env, &o); fault.clear();
  XrSystemGetInfo sys{XR_TYPE_SYSTEM_GET_INFO}; sys.formFactor = XR_FORM_FACTOR_HEAD_MOUNTED_DISPLAY;
  const bool up = (instance || createInstance()) && ok(xrGetSystem(instance, &sys, &systemId), "xrGetSystem") && createSession() && (createFloor(), createActions());
  if (!up) return mks(env, fault.empty() ? "no headset" : fault.c_str());
  if (hasHands) {
    PFN_xrCreateHandTrackerEXT make = nullptr; get("xrCreateHandTrackerEXT", make); get("xrLocateHandJointsEXT", locateJoints);
    XrSystemHandTrackingPropertiesEXT ht{XR_TYPE_SYSTEM_HAND_TRACKING_PROPERTIES_EXT}; XrSystemProperties sp{XR_TYPE_SYSTEM_PROPERTIES}; sp.next = &ht; xrGetSystemProperties(instance, systemId, &sp);
    for (int h = 0; h < 2 && ht.supportsHandTracking && make; h++) { XrHandTrackerCreateInfoEXT c{XR_TYPE_HAND_TRACKER_CREATE_INFO_EXT}; c.hand = h ? XR_HAND_RIGHT_EXT : XR_HAND_LEFT_EXT; c.handJointSet = XR_HAND_JOINT_SET_DEFAULT_EXT; if (XR_FAILED(make(session, &c, &tracker[h]))) tracker[h] = XR_NULL_HANDLE; }
  }
  if (hasRate) {
    get("xrRequestDisplayRefreshRateFB", askRate); get("xrGetDisplayRefreshRateFB", getRate); get("xrEnumerateDisplayRefreshRatesFB", listRates);
    if (askRate && F(env, a[0]) > 0) askRate(session, F(env, a[0]));
  }
  if (hasPerf) { PFN_xrPerfSettingsSetPerformanceLevelEXT set = nullptr; get("xrPerfSettingsSetPerformanceLevelEXT", set); if (set) { set(session, XR_PERF_SETTINGS_DOMAIN_CPU_EXT, XR_PERF_SETTINGS_LEVEL_SUSTAINED_HIGH_EXT); set(session, XR_PERF_SETTINGS_DOMAIN_GPU_EXT, XR_PERF_SETTINGS_LEVEL_SUSTAINED_HIGH_EXT); } }
  return nullptr;
}
// layer(scale, samples) → { error } or { width, height, samples }: the picture both eyes are drawn into, side by side
FN(layer) {
  ARGS(2); napi_value o; napi_create_object(env, &o); fault.clear();
  if (!createChain(F(env, a[0]), I(env, a[1]))) { put(env, o, "error", mks(env, fault.c_str())); return o; }
  put(env, o, "width", mki(env, eyeW * 2)); put(env, o, "height", mki(env, eyeH)); put(env, o, "samples", mki(env, samples)); return o;
}
FN(setFoveation) { ARGS(1); foveate(I(env, a[0])); return nullptr; }
// Is there a headset at all? Asked once, before the game decides what it is.
FN(supported) { XrSystemGetInfo sys{XR_TYPE_SYSTEM_GET_INFO}; sys.formFactor = XR_FORM_FACTOR_HEAD_MOUNTED_DISPLAY; return mkb(env, (instance || createInstance()) && XR_SUCCEEDED(xrGetSystem(instance, &sys, &systemId))); }
FN(rates) { napi_value r; napi_create_array(env, &r); if (!listRates) return r; uint32_t n = 0; listRates(session, 0, &n, nullptr); std::vector<float> v(n); listRates(session, n, &n, v.data()); for (uint32_t i = 0; i < n; i++) napi_set_element(env, r, i, mkd(env, v[i])); return r; }
FN(setRate) { ARGS(1); if (askRate) askRate(session, F(env, a[0])); return nullptr; }
// poll() → 0 waiting for the headset, 1 frames are wanted, 2 over
FN(poll) { if (instance && session) events(); return mki(env, leaving ? 2 : running ? 1 : 0); }

/**
 * begin(numbers): wait for the headset to want a frame, and say everything about it. True if it is to be drawn.
 *  0 framebuffer, 1 time shown (ms), 2 session state, 3 display rate, 4 the head is known,
 *  5.. two eyes of 11: pose 7, field of view 4 (left, right, up, down);
 *  27.. two hands of 24: tracked, grip known, grip 7, aim known, aim 7, trigger, squeeze, stick x, stick y, pressed bits, touched bits, bare hand;
 *  75.. two hands of 26 joints of 8: pose 7, radius (-1 where it is not known).
 */
FN(begin) {
  ARGS(1); Buf b(env, a[0]); double* o = (double*)b.p; if (b.n < 491 * 8 || !running) return mkb(env, false);
  XrFrameWaitInfo w{XR_TYPE_FRAME_WAIT_INFO}; frame = {XR_TYPE_FRAME_STATE};
  if (!ok(xrWaitFrame(session, &w, &frame), "xrWaitFrame")) return mkb(env, false);
  XrFrameBeginInfo bi{XR_TYPE_FRAME_BEGIN_INFO}; xrBeginFrame(session, &bi);
  XrViewLocateInfo li{XR_TYPE_VIEW_LOCATE_INFO}; li.viewConfigurationType = XR_VIEW_CONFIGURATION_TYPE_PRIMARY_STEREO; li.displayTime = frame.predictedDisplayTime; li.space = floorSpace;
  XrViewState vs{XR_TYPE_VIEW_STATE}; uint32_t n = 2; posed = XR_SUCCEEDED(xrLocateViews(session, &li, &vs, 2, &n, views)) && (vs.viewStateFlags & XR_VIEW_STATE_ORIENTATION_VALID_BIT);
  o[1] = frame.predictedDisplayTime / 1e6; o[2] = state; float rate = 0; if (getRate) getRate(session, &rate); o[3] = rate; o[4] = posed;
  double* p = o + 5; for (auto& v : views) { p = writePose(p, v.pose); *p++ = v.fov.angleLeft; *p++ = v.fov.angleRight; *p++ = v.fov.angleUp; *p++ = v.fov.angleDown; }
  XrActiveActionSet on{actions, XR_NULL_PATH}; XrActionsSyncInfo si{XR_TYPE_ACTIONS_SYNC_INFO}; si.countActiveActionSets = 1; si.activeActionSets = &on; xrSyncActions(session, &si);
  for (int h = 0; h < 2; h++, p += 24) {
    std::fill(p, p + 24, 0.0); XrActionStateGetInfo g{XR_TYPE_ACTION_STATE_GET_INFO}; g.action = action[GRIP]; g.subactionPath = hand[h]; XrActionStatePose sp{XR_TYPE_ACTION_STATE_POSE}; xrGetActionStatePose(session, &g, &sp);
    XrSpaceLocation l{XR_TYPE_SPACE_LOCATION}; p[0] = sp.isActive;
    if (sp.isActive && XR_SUCCEEDED(xrLocateSpace(grip[h], floorSpace, frame.predictedDisplayTime, &l)) && good(l.locationFlags)) { p[1] = 1; writePose(p + 2, l.pose); }
    l = {XR_TYPE_SPACE_LOCATION}; if (sp.isActive && XR_SUCCEEDED(xrLocateSpace(aim[h], floorSpace, frame.predictedDisplayTime, &l)) && good(l.locationFlags)) { p[9] = 1; writePose(p + 10, l.pose); }
    p[17] = axis(TRIGGER, h); p[18] = axis(SQUEEZE, h);
    g.action = action[STICK]; XrActionStateVector2f v{XR_TYPE_ACTION_STATE_VECTOR2F}; xrGetActionStateVector2f(session, &g, &v); if (v.isActive) { p[19] = v.currentState.x; p[20] = -v.currentState.y; }
    p[21] = (p[17] > 0.5) | (p[18] > 0.5) << 1 | press(STICK_CLICK, h) << 3 | press(LOW, h) << 4 | press(HIGH, h) << 5;
    p[22] = press(TRIGGER_TOUCH, h) | press(STICK_TOUCH, h) << 3 | press(LOW_TOUCH, h) << 4 | press(HIGH_TOUCH, h) << 5;
  }
  for (int h = 0; h < 2; h++, p += 26 * 8) {
    XrHandJointLocationEXT j[XR_HAND_JOINT_COUNT_EXT]; XrHandJointLocationsEXT ls{XR_TYPE_HAND_JOINT_LOCATIONS_EXT}; ls.jointCount = XR_HAND_JOINT_COUNT_EXT; ls.jointLocations = j; XrHandJointsLocateInfoEXT q{XR_TYPE_HAND_JOINTS_LOCATE_INFO_EXT}; q.baseSpace = floorSpace; q.time = frame.predictedDisplayTime;
    const bool bare = tracker[h] && !o[27 + h * 24] && XR_SUCCEEDED(locateJoints(tracker[h], &q, &ls)) && ls.isActive; o[27 + h * 24 + 23] = bare;
    for (int i = 0; bare && i < 26; i++) { writePose(p + i * 8, j[i].pose); p[i * 8 + 7] = good(j[i].locationFlags) ? j[i].radius : -1; }
  }
  if (!frame.shouldRender || !posed) return mkb(env, false);
  XrSwapchainImageAcquireInfo ai{XR_TYPE_SWAPCHAIN_IMAGE_ACQUIRE_INFO}; XrSwapchainImageWaitInfo wi{XR_TYPE_SWAPCHAIN_IMAGE_WAIT_INFO}; wi.timeout = XR_INFINITE_DURATION;
  xrAcquireSwapchainImage(chain, &ai, &image); xrWaitSwapchainImage(chain, &wi); o[0] = fbos[image];
  return mkb(env, true);
}
// end(drawn)
FN(end) {
  ARGS(1); const bool drawn = B(env, a[0]);
  XrCompositionLayerProjectionView pv[2]; XrCompositionLayerProjection layer{XR_TYPE_COMPOSITION_LAYER_PROJECTION}; const XrCompositionLayerBaseHeader* layers[] = {(XrCompositionLayerBaseHeader*)&layer};
  if (drawn) {
    GLint was = 0; glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &was); glBindFramebuffer(GL_DRAW_FRAMEBUFFER, fbos[image]); const GLenum done[] = {GL_DEPTH_STENCIL_ATTACHMENT}; glInvalidateFramebuffer(GL_DRAW_FRAMEBUFFER, 1, done); glBindFramebuffer(GL_DRAW_FRAMEBUFFER, was); glFlush();
    XrSwapchainImageReleaseInfo ri{XR_TYPE_SWAPCHAIN_IMAGE_RELEASE_INFO}; xrReleaseSwapchainImage(chain, &ri);
    for (int i = 0; i < 2; i++) { pv[i] = {XR_TYPE_COMPOSITION_LAYER_PROJECTION_VIEW}; pv[i].pose = views[i].pose; pv[i].fov = views[i].fov; pv[i].subImage.swapchain = chain; pv[i].subImage.imageRect = {{i * eyeW, 0}, {eyeW, eyeH}}; }
    layer.space = floorSpace; layer.viewCount = 2; layer.views = pv;
  }
  XrFrameEndInfo e{XR_TYPE_FRAME_END_INFO}; e.displayTime = frame.predictedDisplayTime; e.environmentBlendMode = XR_ENVIRONMENT_BLEND_MODE_OPAQUE; e.layerCount = drawn ? 1 : 0; e.layers = layers;
  ok(xrEndFrame(session, &e), "xrEndFrame"); return nullptr;
}
FN(pulse) { ARGS(3); const int h = I(env, a[0]) & 1; if (!session) return nullptr; XrHapticVibration v{XR_TYPE_HAPTIC_VIBRATION}; v.amplitude = F(env, a[1]); v.duration = (XrDuration)(D(env, a[2]) * 1e6); v.frequency = XR_FREQUENCY_UNSPECIFIED; XrHapticActionInfo i{XR_TYPE_HAPTIC_ACTION_INFO}; i.action = action[HAPTIC]; i.subactionPath = hand[h]; xrApplyHapticFeedback(session, &i, (XrHapticBaseHeader*)&v); return nullptr; }
FN(quit) { if (session && running) xrRequestExitSession(session); else leaving = true; return nullptr; }

void registerXr(napi_env env, napi_value exports) {
  static const Fn all[] = {{"start", start}, {"layer", layer}, {"supported", supported}, {"setFoveation", setFoveation}, {"rates", rates}, {"setRate", setRate}, {"poll", poll}, {"begin", begin}, {"end", end}, {"pulse", pulse}, {"quit", quit}};
  napi_value o; napi_create_object(env, &o); defineAll(env, o, all, sizeof all / sizeof *all); put(env, exports, "xr", o);
}
