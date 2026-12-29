#pragma once
#include <node_api.h>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#ifdef __ANDROID__
#include <android/log.h>
#define LOG(...) __android_log_print(ANDROID_LOG_INFO, "kangaroo", __VA_ARGS__)
#else
#define LOG(...) (fprintf(stderr, "[native] " __VA_ARGS__), fputc('\n', stderr))
#endif

struct Fn { const char* name; napi_callback fn; };
#define ARGS(N) napi_value a[N]; size_t argc = N; napi_get_cb_info(env, info, &argc, a, nullptr, nullptr)

static inline uint32_t U(napi_env e, napi_value v) { uint32_t x = 0; napi_get_value_uint32(e, v, &x); return x; }
static inline int32_t I(napi_env e, napi_value v) { int32_t x = 0; napi_get_value_int32(e, v, &x); return x; }
static inline double D(napi_env e, napi_value v) { double x = 0; napi_get_value_double(e, v, &x); return x; }
static inline float F(napi_env e, napi_value v) { return (float)D(e, v); }
static inline intptr_t Z(napi_env e, napi_value v) { int64_t x = 0; napi_get_value_int64(e, v, &x); return (intptr_t)x; }
static inline bool B(napi_env e, napi_value v) { bool x = false; if (napi_get_value_bool(e, v, &x) != napi_ok) x = U(e, v) != 0; return x; }
static inline napi_value mku(napi_env e, uint32_t v) { napi_value r; napi_create_uint32(e, v, &r); return r; }
static inline napi_value mki(napi_env e, int32_t v) { napi_value r; napi_create_int32(e, v, &r); return r; }
static inline napi_value mkd(napi_env e, double v) { napi_value r; napi_create_double(e, v, &r); return r; }
static inline napi_value mkb(napi_env e, bool v) { napi_value r; napi_get_boolean(e, v, &r); return r; }
static inline napi_value mks(napi_env e, const char* v) { napi_value r; napi_create_string_utf8(e, v ? v : "", NAPI_AUTO_LENGTH, &r); return r; }
static inline void put(napi_env e, napi_value o, const char* k, napi_value v) { napi_set_named_property(e, o, k, v); }

struct Str {
  std::string s; const char* p;
  Str(napi_env e, napi_value v) { size_t n = 0; napi_get_value_string_utf8(e, v, nullptr, 0, &n); s.resize(n); napi_get_value_string_utf8(e, v, &s[0], n + 1, &n); p = s.c_str(); }
};

/** The bytes of a typed array, a DataView or an ArrayBuffer; nothing for anything else. */
struct Buf {
  uint8_t* p = nullptr; size_t n = 0; size_t each = 1;
  Buf(napi_env e, napi_value v) {
    bool is = false;
    if (napi_is_typedarray(e, v, &is) == napi_ok && is) {
      napi_typedarray_type t; size_t len; void* d; napi_value ab; size_t off;
      napi_get_typedarray_info(e, v, &t, &len, &d, &ab, &off);
      static const uint8_t sizes[] = {1, 1, 1, 2, 2, 4, 4, 4, 8, 8, 8};
      each = sizes[t]; p = (uint8_t*)d; n = len * each; return;
    }
    if (napi_is_dataview(e, v, &is) == napi_ok && is) { void* d; napi_value ab; size_t off; napi_get_dataview_info(e, v, &n, &d, &ab, &off); p = (uint8_t*)d; return; }
    if (napi_is_arraybuffer(e, v, &is) == napi_ok && is) { void* d; napi_get_arraybuffer_info(e, v, &d, &n); p = (uint8_t*)d; }
  }
};

static inline void defineAll(napi_env e, napi_value o, const Fn* f, size_t n) {
  for (size_t i = 0; i < n; i++) { napi_value v; napi_create_function(e, f[i].name, NAPI_AUTO_LENGTH, f[i].fn, nullptr, &v); put(e, o, f[i].name, v); }
}

void registerGl(napi_env env, napi_value exports);
void registerXr(napi_env env, napi_value exports);
void registerAudio(napi_env env, napi_value exports);
void registerSystem(napi_env env, napi_value exports);
