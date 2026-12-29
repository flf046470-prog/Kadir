// WebGL2 on GLES 3: the calls that need more than passing on. The rest is written by gen.py.
#include "common.h"
#include <EGL/egl.h>
#include <GLES3/gl32.h>
#include <GLES2/gl2ext.h>
#include <algorithm>

EGLDisplay gDisplay = EGL_NO_DISPLAY; EGLConfig gConfig = nullptr; EGLContext gContext = EGL_NO_CONTEXT; EGLSurface gSurface = EGL_NO_SURFACE;

#include "gl_gen.inc"

#define FN(name) static napi_value name(napi_env env, napi_callback_info info)

FN(open) {
  gDisplay = eglGetDisplay(EGL_DEFAULT_DISPLAY);
  EGLint major, minor;
  if (!eglInitialize(gDisplay, &major, &minor)) { napi_throw_error(env, nullptr, "no EGL display"); return nullptr; }
  eglBindAPI(EGL_OPENGL_ES_API);
  const EGLint want[] = {EGL_RENDERABLE_TYPE, 0x40, EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, 8, EGL_DEPTH_SIZE, 0, EGL_STENCIL_SIZE, 0, EGL_NONE};
  EGLConfig all[64]; EGLint count = 0;
  eglChooseConfig(gDisplay, want, all, 64, &count);
  for (int i = 0; i < count && !gConfig; i++) {
    EGLint samples = 0, red = 0; eglGetConfigAttrib(gDisplay, all[i], EGL_SAMPLES, &samples); eglGetConfigAttrib(gDisplay, all[i], EGL_RED_SIZE, &red);
    if (samples == 0 && red == 8) gConfig = all[i];
  }
  const EGLint ctx[] = {EGL_CONTEXT_MAJOR_VERSION, 3, EGL_CONTEXT_MINOR_VERSION, 2, EGL_NONE};
  const EGLint size[] = {EGL_WIDTH, 16, EGL_HEIGHT, 16, EGL_NONE};
  if (gConfig) { gContext = eglCreateContext(gDisplay, gConfig, EGL_NO_CONTEXT, ctx); gSurface = eglCreatePbufferSurface(gDisplay, gConfig, size); }
  if (!eglMakeCurrent(gDisplay, gSurface, gSurface, gContext)) { napi_throw_error(env, nullptr, "no GLES 3.2 context"); return nullptr; }
  LOG("GL: %s, %s", glGetString(GL_RENDERER), glGetString(GL_VERSION));
  return nullptr;
}

template <void (*Gen)(GLsizei, GLuint*)> FN(make) { GLuint id = 0; Gen(1, &id); return mku(env, id); }
template <void (*Del)(GLsizei, const GLuint*)> FN(drop) { ARGS(1); GLuint id = U(env, a[0]); Del(1, &id); return nullptr; }
#define MAKER(T) static void gen##T(GLsizei n, GLuint* p) { glGen##T(n, p); } static void del##T(GLsizei n, const GLuint* p) { glDelete##T(n, p); }
MAKER(Textures) MAKER(Buffers) MAKER(Framebuffers) MAKER(Renderbuffers) MAKER(VertexArrays) MAKER(Samplers) MAKER(Queries) MAKER(TransformFeedbacks)

FN(createProgram) { return mku(env, glCreateProgram()); }
FN(createShader) { ARGS(1); return mku(env, glCreateShader(U(env, a[0]))); }
FN(deleteProgram) { ARGS(1); glDeleteProgram(U(env, a[0])); return nullptr; }
FN(deleteShader) { ARGS(1); glDeleteShader(U(env, a[0])); return nullptr; }
FN(shaderSource) { ARGS(2); Str s(env, a[1]); glShaderSource(U(env, a[0]), 1, &s.p, nullptr); return nullptr; }
// (target, framebuffer, it is the headset's). What goes to the headset has its colours encoded already, as on a page:
// the chip must not encode them again there, and must everywhere else.
FN(bindFramebuffer) {
  ARGS(3); glBindFramebuffer(U(env, a[0]), U(env, a[1]));
  static int control = -1; if (control < 0) { const char* x = (const char*)glGetString(GL_EXTENSIONS); control = x && strstr(x, "GL_EXT_sRGB_write_control"); if (!control) LOG("no sRGB write control: the picture will be too bright"); }
  static bool raw = false; const bool want = B(env, a[2]); if (control && want != raw) { raw = want; if (raw) glDisable(GL_FRAMEBUFFER_SRGB_EXT); else glEnable(GL_FRAMEBUFFER_SRGB_EXT); }
  return nullptr;
}
FN(getShaderInfoLog) { ARGS(1); char t[8192] = ""; glGetShaderInfoLog(U(env, a[0]), sizeof t, nullptr, t); return mks(env, t); }
FN(getProgramInfoLog) { ARGS(1); char t[8192] = ""; glGetProgramInfoLog(U(env, a[0]), sizeof t, nullptr, t); return mks(env, t); }
FN(getShaderParameter) { ARGS(2); GLint v = 0; glGetShaderiv(U(env, a[0]), U(env, a[1]), &v); return mki(env, v); }
FN(getProgramParameter) { ARGS(2); GLint v = 0; glGetProgramiv(U(env, a[0]), U(env, a[1]), &v); return mki(env, v); }
FN(getUniformLocation) { ARGS(2); Str s(env, a[1]); return mki(env, glGetUniformLocation(U(env, a[0]), s.p)); }
template <void (*Get)(GLuint, GLuint, GLsizei, GLsizei*, GLint*, GLenum*, GLchar*)> FN(active) {
  ARGS(2); char name[512] = ""; GLint size = 0; GLenum type = 0;
  Get(U(env, a[0]), U(env, a[1]), sizeof name, nullptr, &size, &type, name);
  napi_value o; napi_create_object(env, &o); put(env, o, "name", mks(env, name)); put(env, o, "size", mki(env, size)); put(env, o, "type", mku(env, type)); return o;
}
static void activeUniform(GLuint p, GLuint i, GLsizei n, GLsizei* l, GLint* s, GLenum* t, GLchar* c) { glGetActiveUniform(p, i, n, l, s, t, c); }
static void activeAttrib(GLuint p, GLuint i, GLsizei n, GLsizei* l, GLint* s, GLenum* t, GLchar* c) { glGetActiveAttrib(p, i, n, l, s, t, c); }

FN(getString) { ARGS(1); return mks(env, (const char*)glGetString(U(env, a[0]))); }
FN(getInts) { ARGS(2); GLint v[128] = {0}; glGetIntegerv(U(env, a[0]), v); uint32_t n = std::min(128u, U(env, a[1])); napi_value r; napi_create_array_with_length(env, n, &r); for (uint32_t i = 0; i < n; i++) napi_set_element(env, r, i, mki(env, v[i])); return r; }
FN(getFloats) { ARGS(2); GLfloat v[16] = {0}; glGetFloatv(U(env, a[0]), v); uint32_t n = std::min(16u, U(env, a[1])); napi_value r; napi_create_array_with_length(env, n, &r); for (uint32_t i = 0; i < n; i++) napi_set_element(env, r, i, mkd(env, v[i])); return r; }
FN(getShaderPrecisionFormat) { ARGS(2); GLint range[2] = {0}, precision = 0; glGetShaderPrecisionFormat(U(env, a[0]), U(env, a[1]), range, &precision); napi_value o; napi_create_object(env, &o); put(env, o, "rangeMin", mki(env, range[0])); put(env, o, "rangeMax", mki(env, range[1])); put(env, o, "precision", mki(env, precision)); return o; }
FN(getQueryParameter) { ARGS(2); GLuint v = 0; glGetQueryObjectuiv(U(env, a[0]), U(env, a[1]), &v); return mku(env, v); }
FN(getActiveUniformBlockParameter) { ARGS(3); GLint v = 0; glGetActiveUniformBlockiv(U(env, a[0]), U(env, a[1]), U(env, a[2]), &v); return mki(env, v); }
FN(getActiveUniformBlockName) { ARGS(2); char t[256] = ""; glGetActiveUniformBlockName(U(env, a[0]), U(env, a[1]), sizeof t, nullptr, t); return mks(env, t); }

// uniformfv(kind, location, data): kind is the number of components, +10 for ints, +20 for unsigned.
FN(uniformv) {
  ARGS(5); GLint at = I(env, a[1]); Buf d(env, a[2]); size_t from = argc > 3 ? U(env, a[3]) : 0, len = argc > 4 ? U(env, a[4]) : 0;
  const uint32_t kind = U(env, a[0]), c = kind % 10; const GLsizei n = (GLsizei)((len ? len : d.n / 4 - from) / c); const void* p = d.p + from * 4;
  switch (kind) {
    case 1: glUniform1fv(at, n, (const GLfloat*)p); break; case 2: glUniform2fv(at, n, (const GLfloat*)p); break;
    case 3: glUniform3fv(at, n, (const GLfloat*)p); break; case 4: glUniform4fv(at, n, (const GLfloat*)p); break;
    case 11: glUniform1iv(at, n, (const GLint*)p); break; case 12: glUniform2iv(at, n, (const GLint*)p); break;
    case 13: glUniform3iv(at, n, (const GLint*)p); break; case 14: glUniform4iv(at, n, (const GLint*)p); break;
    case 21: glUniform1uiv(at, n, (const GLuint*)p); break; case 22: glUniform2uiv(at, n, (const GLuint*)p); break;
    case 23: glUniform3uiv(at, n, (const GLuint*)p); break; case 24: glUniform4uiv(at, n, (const GLuint*)p); break;
  }
  return nullptr;
}
// uniformm(columns * 10 + rows, location, transpose, data)
FN(uniformm) {
  ARGS(4); GLint at = I(env, a[1]); GLboolean t = B(env, a[2]); Buf d(env, a[3]); const GLfloat* p = (const GLfloat*)d.p; const uint32_t k = U(env, a[0]); const GLsizei n = (GLsizei)(d.n / 4 / ((k / 10) * (k % 10)));
  switch (k) {
    case 22: glUniformMatrix2fv(at, n, t, p); break; case 33: glUniformMatrix3fv(at, n, t, p); break; case 44: glUniformMatrix4fv(at, n, t, p); break;
    case 23: glUniformMatrix2x3fv(at, n, t, p); break; case 32: glUniformMatrix3x2fv(at, n, t, p); break; case 24: glUniformMatrix2x4fv(at, n, t, p); break;
    case 42: glUniformMatrix4x2fv(at, n, t, p); break; case 34: glUniformMatrix3x4fv(at, n, t, p); break; case 43: glUniformMatrix4x3fv(at, n, t, p); break;
  }
  return nullptr;
}

FN(bufferData) {
  ARGS(5); Buf d(env, a[1]); const GLenum target = U(env, a[0]), usage = U(env, a[2]);
  if (!d.p && d.n == 0) { glBufferData(target, Z(env, a[1]), nullptr, usage); return nullptr; }
  const size_t from = argc > 3 ? U(env, a[3]) * d.each : 0, len = argc > 4 && U(env, a[4]) ? U(env, a[4]) * d.each : d.n - from;
  glBufferData(target, len, d.p + from, usage); return nullptr;
}
FN(bufferSubData) {
  ARGS(5); Buf d(env, a[2]); const size_t from = argc > 3 ? U(env, a[3]) * d.each : 0, len = argc > 4 && U(env, a[4]) ? U(env, a[4]) * d.each : d.n - from;
  if (d.p) glBufferSubData(U(env, a[0]), Z(env, a[1]), len, d.p + from); return nullptr;
}
FN(getBufferSubData) {
  ARGS(3); Buf d(env, a[2]); const GLenum t = U(env, a[0]); void* p = glMapBufferRange(t, Z(env, a[1]), d.n, GL_MAP_READ_BIT);
  if (p) { memcpy(d.p, p, d.n); glUnmapBuffer(t); } return nullptr;
}

// Pixels as a page means them: rows turned over, colours multiplied by their alpha. GLES has neither.
static std::vector<uint8_t> gScratch;
FN(prepare) {  // (bytes, height, flip, premultiply) → a new Uint8Array
  ARGS(4); Buf d(env, a[0]); const size_t h = std::max(1u, U(env, a[1])), row = d.n / h; const bool flip = B(env, a[2]), pre = B(env, a[3]);
  napi_value ab, out; void* q; napi_create_arraybuffer(env, d.n, &q, &ab); uint8_t* o = (uint8_t*)q;
  for (size_t y = 0; y < h; y++) memcpy(o + y * row, d.p + (flip ? h - 1 - y : y) * row, row);
  if (pre) for (size_t i = 0; i + 3 < d.n; i += 4) { const unsigned al = o[i + 3]; if (al != 255) for (int k = 0; k < 3; k++) o[i + k] = (uint8_t)((o[i + k] * al + 127) / 255); }
  napi_create_typedarray(env, napi_uint8_array, d.n, ab, 0, &out); return out;
}
static const void* pixels(napi_env env, napi_value v) { napi_valuetype t; napi_typeof(env, v, &t); if (t == napi_number) return (const void*)Z(env, v); return Buf(env, v).p; }
FN(texImage2D) { ARGS(9); glTexImage2D(U(env, a[0]), I(env, a[1]), I(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), U(env, a[6]), U(env, a[7]), pixels(env, a[8])); return nullptr; }
FN(texSubImage2D) { ARGS(9); glTexSubImage2D(U(env, a[0]), I(env, a[1]), I(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), U(env, a[6]), U(env, a[7]), pixels(env, a[8])); return nullptr; }
FN(texImage3D) { ARGS(10); glTexImage3D(U(env, a[0]), I(env, a[1]), I(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), I(env, a[6]), U(env, a[7]), U(env, a[8]), pixels(env, a[9])); return nullptr; }
FN(texSubImage3D) { ARGS(11); glTexSubImage3D(U(env, a[0]), I(env, a[1]), I(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), I(env, a[6]), I(env, a[7]), U(env, a[8]), U(env, a[9]), pixels(env, a[10])); return nullptr; }
FN(compressedTexImage2D) { ARGS(7); Buf d(env, a[6]); glCompressedTexImage2D(U(env, a[0]), I(env, a[1]), U(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), d.n, d.p); return nullptr; }
FN(compressedTexSubImage2D) { ARGS(8); Buf d(env, a[7]); glCompressedTexSubImage2D(U(env, a[0]), I(env, a[1]), I(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), U(env, a[6]), d.n, d.p); return nullptr; }
FN(compressedTexImage3D) { ARGS(8); Buf d(env, a[7]); glCompressedTexImage3D(U(env, a[0]), I(env, a[1]), U(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), I(env, a[6]), d.n, d.p); return nullptr; }
FN(compressedTexSubImage3D) { ARGS(10); Buf d(env, a[9]); glCompressedTexSubImage3D(U(env, a[0]), I(env, a[1]), I(env, a[2]), I(env, a[3]), I(env, a[4]), I(env, a[5]), I(env, a[6]), I(env, a[7]), U(env, a[8]), d.n, d.p); return nullptr; }
FN(readPixels) { ARGS(7); glReadPixels(I(env, a[0]), I(env, a[1]), I(env, a[2]), I(env, a[3]), U(env, a[4]), U(env, a[5]), (void*)pixels(env, a[6])); return nullptr; }

static std::vector<GLenum> list(napi_env env, napi_value v) { uint32_t n = 0; napi_get_array_length(env, v, &n); std::vector<GLenum> r(n); for (uint32_t i = 0; i < n; i++) { napi_value e; napi_get_element(env, v, i, &e); r[i] = U(env, e); } return r; }
FN(drawBuffers) { ARGS(1); auto l = list(env, a[0]); glDrawBuffers((GLsizei)l.size(), l.data()); return nullptr; }
FN(invalidateFramebuffer) { ARGS(2); auto l = list(env, a[1]); glInvalidateFramebuffer(U(env, a[0]), (GLsizei)l.size(), l.data()); return nullptr; }
FN(clearBuffer) { ARGS(4); Buf d(env, a[3]); const GLenum b = U(env, a[1]); const GLint i = I(env, a[2]); switch (U(env, a[0])) { case 0: glClearBufferfv(b, i, (GLfloat*)d.p); break; case 1: glClearBufferiv(b, i, (GLint*)d.p); break; default: glClearBufferuiv(b, i, (GLuint*)d.p); } return nullptr; }
FN(transformFeedbackVaryings) { ARGS(3); uint32_t n = 0; napi_get_array_length(env, a[1], &n); std::vector<std::string> s; std::vector<const char*> p; for (uint32_t i = 0; i < n; i++) { napi_value e; napi_get_element(env, a[1], i, &e); s.push_back(Str(env, e).s); } for (auto& x : s) p.push_back(x.c_str()); glTransformFeedbackVaryings(U(env, a[0]), n, p.data(), U(env, a[2])); return nullptr; }

// Fences, kept in a table: a pointer is no number to hand to a script.
static std::vector<GLsync> gSyncs;
FN(fenceSync) { ARGS(2); GLsync s = glFenceSync(U(env, a[0]), U(env, a[1])); for (size_t i = 0; i < gSyncs.size(); i++) if (!gSyncs[i]) { gSyncs[i] = s; return mku(env, i + 1); } gSyncs.push_back(s); return mku(env, gSyncs.size()); }
static GLsync& sync(napi_env env, napi_value v) { static GLsync none; none = nullptr; const uint32_t i = U(env, v); return i && i <= gSyncs.size() ? gSyncs[i - 1] : none; }
FN(clientWaitSync) { ARGS(3); GLsync s = sync(env, a[0]); return mku(env, s ? glClientWaitSync(s, U(env, a[1]), (GLuint64)D(env, a[2])) : GL_WAIT_FAILED); }
FN(getSyncParameter) { ARGS(2); GLint v = GL_SIGNALED; GLsync s = sync(env, a[0]); if (s) glGetSynciv(s, U(env, a[1]), 1, nullptr, &v); return mki(env, v); }
FN(deleteSync) { ARGS(1); GLsync& s = sync(env, a[0]); if (s) glDeleteSync(s); s = nullptr; return nullptr; }

// Many draws from one call, as WEBGL_multi_draw has it. GLES has no such thing everywhere, so they are looped here, where a
// draw costs a tenth of what it does from the script. The shader's gl_DrawID is a uniform by now (host/gl.mjs).
// multiDraw(mode, type or 0 for arrays, counts, starts or byte offsets, how many, instance counts or null)
FN(multiDraw) {
  ARGS(6); const GLenum mode = U(env, a[0]), type = U(env, a[1]); Buf c(env, a[2]), o(env, a[3]), k(env, a[5]); const uint32_t n = U(env, a[4]);
  const GLint *counts = (GLint*)c.p, *starts = (GLint*)o.p, *many = (GLint*)k.p; if (!counts || !starts || c.n < n * 4 || o.n < n * 4 || (many && k.n < n * 4)) return nullptr;
  GLint program = 0; glGetIntegerv(GL_CURRENT_PROGRAM, &program); const GLint id = glGetUniformLocation(program, "_gl_DrawID");
  for (uint32_t i = 0; i < n; i++) {
    if (!counts[i]) continue;
    if (id >= 0) glUniform1i(id, i);
    if (type) { if (many) glDrawElementsInstanced(mode, counts[i], type, (const void*)(intptr_t)starts[i], many[i]); else glDrawElements(mode, counts[i], type, (const void*)(intptr_t)starts[i]); }
    else if (many) glDrawArraysInstanced(mode, starts[i], counts[i], many[i]); else glDrawArrays(mode, starts[i], counts[i]);
  }
  return nullptr;
}

static const Fn kGl[] = {
  {"open", open}, {"createTexture", make<genTextures>}, {"deleteTexture", drop<delTextures>}, {"createBuffer", make<genBuffers>}, {"deleteBuffer", drop<delBuffers>},
  {"createFramebuffer", make<genFramebuffers>}, {"deleteFramebuffer", drop<delFramebuffers>}, {"createRenderbuffer", make<genRenderbuffers>}, {"deleteRenderbuffer", drop<delRenderbuffers>},
  {"createVertexArray", make<genVertexArrays>}, {"deleteVertexArray", drop<delVertexArrays>}, {"createSampler", make<genSamplers>}, {"deleteSampler", drop<delSamplers>},
  {"createQuery", make<genQueries>}, {"deleteQuery", drop<delQueries>}, {"createTransformFeedback", make<genTransformFeedbacks>}, {"deleteTransformFeedback", drop<delTransformFeedbacks>},
#define E(x) {#x, x}
  E(createProgram), E(createShader), E(deleteProgram), E(deleteShader), E(shaderSource), E(bindFramebuffer), E(getShaderInfoLog), E(getProgramInfoLog), E(getShaderParameter), E(getProgramParameter),
  E(getUniformLocation), {"getActiveUniform", active<activeUniform>}, {"getActiveAttrib", active<activeAttrib>}, E(getString), E(getInts), E(getFloats), E(getShaderPrecisionFormat), E(getQueryParameter),
  E(getActiveUniformBlockParameter), E(getActiveUniformBlockName), E(uniformv), E(uniformm), E(bufferData), E(bufferSubData), E(getBufferSubData), E(prepare), E(texImage2D), E(texSubImage2D), E(texImage3D), E(texSubImage3D),
  E(compressedTexImage2D), E(compressedTexSubImage2D), E(compressedTexImage3D), E(compressedTexSubImage3D), E(readPixels), E(drawBuffers), E(invalidateFramebuffer), E(clearBuffer), E(transformFeedbackVaryings),
  E(fenceSync), E(clientWaitSync), E(getSyncParameter), E(deleteSync), E(multiDraw),
#undef E
};
void registerGl(napi_env env, napi_value exports) {
  napi_value o; napi_create_object(env, &o);
  defineAll(env, o, kGenerated, sizeof kGenerated / sizeof *kGenerated); defineAll(env, o, kGl, sizeof kGl / sizeof *kGl);
  put(env, exports, "gl", o);
}
