// The part of Web Audio the game uses: sounds made of oscillators, recordings, filters and places, mixed on the
// sound card's own thread. host/webaudio.mjs is the other half.
//
// A node is kept by whatever it plays into, and by the script for as long as the script holds it. A source that has
// played out lets go of the chain behind it, so a thousand footsteps leave nothing.
#include "common.h"
#define MA_NO_ENCODING
#define MA_NO_GENERATION
#define MA_NO_ENGINE
#define MA_NO_NODE_GRAPH
#define MA_NO_RESOURCE_MANAGER
#define MINIAUDIO_IMPLEMENTATION
#include "../vendor/miniaudio.h"
#include <algorithm>
#include <cmath>
#include <memory>
#include <mutex>
#include <unordered_map>

namespace {
constexpr int N = 128; double RATE = 48000;
enum Kind { OUT, GAIN, BIQUAD, SOURCE, OSC, PANNER };
struct Node; using Ref = std::shared_ptr<Node>;
struct Event { int type; float v; double t, tc; };  // 0 set, 1 linear, 2 exponential, 3 towards

struct Param {
  float value = 0; std::vector<Event> events; std::vector<Ref> in;
  float at(double t) {
    // What is over is folded into `value`, so a sound that has been playing for an hour is as cheap as a new one.
    while (!events.empty()) {
      Event& e = events[0];
      if (e.type == 0) { if (e.t > t) return value; value = e.v; from = e.t; events.erase(events.begin()); continue; }
      if (e.type == 3) {
        if (e.t > t) return value;
        if (events.size() > 1 && events[1].t <= t && events[1].type != 1 && events[1].type != 2) { value = towards(e, events[1].t); from = events[1].t; events.erase(events.begin()); continue; }
        return towards(e, t);
      }
      if (e.t <= t) { value = e.v; from = e.t; events.erase(events.begin()); continue; }
      const double k = e.t > from ? std::min(1.0, std::max(0.0, (t - from) / (e.t - from))) : 1;
      if (e.type == 1) return value + (e.v - value) * (float)k;
      return value * e.v > 0 ? value * std::pow(e.v / value, (float)k) : value;
    }
    return value;
  }
  double from = 0;
  float towards(const Event& e, double t) const { return e.v + (value - e.v) * (float)std::exp(-(t - e.t) / std::max(1e-4, e.tc)); }
};

struct Clip { std::vector<std::vector<float>> ch; double rate = 48000; };

struct Node {
  Kind kind; int shape = 0; Param p[3]; std::vector<Ref> in; bool held = true, done = false; long block = -1; float out[2][N];
  // a source's and an oscillator's
  std::shared_ptr<Clip> clip; double pos = 0, start = -1, stop = 1e18, phase = 0; bool loop = false;
  float z[2][2] = {{0}}; float ear[2][64] = {{0}}, shade[2] = {0, 0}, gain[2] = {0, 0}; int w = 0; bool placed = false; float dist[3] = {1, 10000, 1};
};
std::mutex lock; std::unordered_map<uint32_t, Ref> held; std::unordered_map<uint32_t, std::shared_ptr<Clip>> clips; uint32_t next = 1; Ref dest; long blockNo = 0; double now = 0; bool on = false, paused = false;
float ear[9] = {0, 0, 0, 0, 0, -1, 0, 1, 0};  // where the listener is, faces, and has up

float mixParam(Param& p, double t);
void pull(Node& n) {
  if (n.block == blockNo) return; n.block = blockNo; float(&o)[2][N] = n.out; memset(o, 0, sizeof o); const double t1 = now + N / RATE;
  if (n.kind == SOURCE || n.kind == OSC) {
    if (n.start < 0 || n.start >= t1) return;
    if (now >= n.stop || (n.kind == SOURCE && !n.clip)) { n.done = true; return; }
    const int a = std::max(0, (int)((n.start - now) * RATE)), b = std::min((double)N, (n.stop - now) * RATE);
    if (n.kind == OSC) {
      const double f0 = mixParam(n.p[0], now) * std::pow(2.0, n.p[1].at(now) / 1200) / RATE;
      for (int i = a; i < b; i++) {
        const double x = n.phase; float s = 0; auto blep = [&](double y) { y -= std::floor(y); if (y < f0) { y /= f0; return y + y - y * y - 1; } if (y > 1 - f0) { y = (y - 1) / f0; return y * y + y + y + 1; } return 0.0; };
        switch (n.shape) { case 0: s = std::sin(x * 6.283185307179586); break; case 1: s = (x < .5 ? 1 : -1) + blep(x) - blep(x + .5); break; case 2: { const double y = x + .5 - std::floor(x + .5); s = 2 * y - 1 - blep(x + .5); break; } default: s = x < .25 ? 4 * x : x < .75 ? 2 - 4 * x : 4 * x - 4; }
        o[0][i] = o[1][i] = s; n.phase += f0; n.phase -= std::floor(n.phase);
      }
      return;
    }
    const Clip& c = *n.clip; const double len = c.ch[0].size(), step = std::max(0.0f, n.p[0].at(now)) * c.rate / RATE; const auto &l = c.ch[0], &r = c.ch[c.ch.size() > 1 ? 1 : 0];
    for (int i = a; i < b; i++) {
      if (n.pos >= len) { if (!n.loop) { n.done = true; break; } n.pos = std::fmod(n.pos, len); }
      const size_t j = (size_t)n.pos, k = j + 1 < len ? j + 1 : n.loop ? 0 : j; const float f = n.pos - j;
      o[0][i] = l[j] + (l[k] - l[j]) * f; o[1][i] = r[j] + (r[k] - r[j]) * f; n.pos += step;
    }
    return;
  }
  for (auto& x : n.in) { pull(*x); if (x->kind <= PANNER) for (int c = 0; c < 2; c++) for (int i = 0; i < N; i++) o[c][i] += x->out[c][i]; }
  if (n.kind == GAIN) { const float g0 = mixParam(n.p[0], now), g1 = n.p[0].events.empty() && n.p[0].in.empty() ? g0 : n.p[0].at(t1) + (g0 - n.p[0].at(now)); for (int c = 0; c < 2; c++) for (int i = 0; i < N; i++) o[c][i] *= g0 + (g1 - g0) * i / N; }
  else if (n.kind == BIQUAD) {
    const double f = std::min(RATE * .49, std::max(5.0, (double)mixParam(n.p[0], now))), q = n.p[1].at(now), w = 6.283185307179586 * f / RATE, cs = std::cos(w), sn = std::sin(w);
    const double al = sn / (2 * (n.shape == 2 ? std::max(1e-3, q) : std::pow(10, q / 20))); double b0, b1, b2; const double a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
    if (n.shape == 0) { b1 = 1 - cs; b0 = b2 = b1 / 2; } else if (n.shape == 1) { b1 = -1 - cs; b0 = b2 = -b1 / 2; } else { b0 = al; b1 = 0; b2 = -al; }
    for (int c = 0; c < 2; c++) for (int i = 0; i < N; i++) { const float x = o[c][i], y = (b0 * x + n.z[c][0]) / a0; n.z[c][0] = b1 * x - a1 * y + n.z[c][1]; n.z[c][1] = b2 * x - a2 * y; if (std::fabs(n.z[c][0]) < 1e-20f) n.z[c][0] = 0; o[c][i] = y; }
  } else if (n.kind == PANNER) {
    // Two ears on a head: further from one is later, duller and quieter there, and behind is duller in both.
    float d[3]; for (int k = 0; k < 3; k++) d[k] = n.p[k].at(now) - ear[k]; const float far = std::sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    const float* fw = ear + 3; const float* up = ear + 6; float rt[3] = {fw[1] * up[2] - fw[2] * up[1], fw[2] * up[0] - fw[0] * up[2], fw[0] * up[1] - fw[1] * up[0]};
    const float side = far > 1e-3 ? (d[0] * rt[0] + d[1] * rt[1] + d[2] * rt[2]) / far : 0, ahead = far > 1e-3 ? (d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2]) / far : 1;
    const float ref = n.dist[0], level = ref / (ref + n.dist[2] * (std::min(std::max(far, ref), std::max(ref, n.dist[1])) - ref));
    const float pan = (side + 1) * .25f * 3.14159265f; const float to[2] = {std::cos(pan) * 1.15f * level, std::sin(pan) * 1.15f * level};
    const float cut[2] = {std::min(1.f, 1.f - std::max(0.f, side) * .72f - std::max(0.f, -ahead) * .25f), std::min(1.f, 1.f - std::max(0.f, -side) * .72f - std::max(0.f, -ahead) * .25f)};
    const int late[2] = {(int)(std::max(0.f, side) * 31), (int)(std::max(0.f, -side) * 31)};
    if (!n.placed) { n.gain[0] = to[0]; n.gain[1] = to[1]; n.placed = true; }
    for (int i = 0; i < N; i++) { const float m = (o[0][i] + o[1][i]) * .5f; n.ear[0][n.w] = m; for (int c = 0; c < 2; c++) { const float x = n.ear[0][(n.w - late[c]) & 63]; n.shade[c] += (x - n.shade[c]) * std::max(.12f, cut[c]); o[c][i] = n.shade[c] * (n.gain[c] + (to[c] - n.gain[c]) * i / N); } n.w = (n.w + 1) & 63; }
    n.gain[0] = to[0]; n.gain[1] = to[1];
  }
  // Let go of what has played out, once nothing in the script can ask for more of it.
  bool any = false; for (auto& x : n.in) any |= x->done;
  if (any) n.in.erase(std::remove_if(n.in.begin(), n.in.end(), [](const Ref& x) { return x->done; }), n.in.end());
  if (n.in.empty() && !n.held && n.kind != OUT) n.done = true;
}
float mixParam(Param& p, double t) { float v = p.at(t); for (auto& x : p.in) { pull(*x); v += x->out[0][0]; } if (!p.in.empty()) p.in.erase(std::remove_if(p.in.begin(), p.in.end(), [](const Ref& x) { return x->done; }), p.in.end()); return v; }

float carry[2 * N]; int left = 0;
void render(float* out, uint32_t frames) {
  std::lock_guard<std::mutex> g(lock);
  while (frames) {
    if (!left) { if (dest && !paused) { pull(*dest); for (int i = 0; i < N; i++) for (int c = 0; c < 2; c++) { const float x = dest->out[c][i]; carry[i * 2 + c] = x > .8f ? .8f + .2f * std::tanh((x - .8f) * 5) : x < -.8f ? -.8f + .2f * std::tanh((x + .8f) * 5) : x; } blockNo++; now += N / RATE; } else memset(carry, 0, sizeof carry); left = N; }
    const int n = std::min<int>(left, frames); memcpy(out, carry + (N - left) * 2, n * 8); out += n * 2; left -= n; frames -= n;
  }
}
ma_device device;
Ref node(napi_env env, napi_value v) { auto i = held.find(U(env, v)); return i == held.end() ? nullptr : i->second; }
}  // namespace

#define FN(name) static napi_value name(napi_env env, napi_callback_info info)
FN(open) {
  if (!dest) { dest = std::make_shared<Node>(); dest->kind = OUT; held[0] = dest; }
  ARGS(1); const bool quiet = argc > 0 && B(env, a[0]);
  if (on || quiet) return mkb(env, on);
  ma_device_config c = ma_device_config_init(ma_device_type_playback); c.playback.format = ma_format_f32; c.playback.channels = 2; c.sampleRate = 48000; c.periodSizeInFrames = 480; c.performanceProfile = ma_performance_profile_low_latency;
  c.dataCallback = [](ma_device*, void* out, const void*, ma_uint32 n) { render((float*)out, n); };
#ifdef __ANDROID__
  c.aaudio.usage = ma_aaudio_usage_game;
#endif
  on = ma_device_init(nullptr, &c, &device) == MA_SUCCESS && ma_device_start(&device) == MA_SUCCESS; LOG("sound: %s", on ? device.playback.name : "none"); return mkb(env, on);
}
FN(time) { return mkd(env, now); }
FN(pause) { ARGS(1); std::lock_guard<std::mutex> g(lock); paused = B(env, a[0]); return nullptr; }
FN(create) { ARGS(2); auto n = std::make_shared<Node>(); n->kind = (Kind)U(env, a[0]); n->shape = U(env, a[1]); if (n->kind == GAIN || n->kind == SOURCE) n->p[0].value = 1; if (n->kind == BIQUAD) { n->p[0].value = 350; n->p[1].value = 1; } if (n->kind == OSC) n->p[0].value = 440; std::lock_guard<std::mutex> g(lock); held[next] = n; return mku(env, next++); }
FN(shape) { ARGS(2); std::lock_guard<std::mutex> g(lock); if (auto n = node(env, a[0])) n->shape = U(env, a[1]); return nullptr; }
FN(letGo) { ARGS(1); std::lock_guard<std::mutex> g(lock); if (auto n = node(env, a[0])) { n->held = false; if (n->kind == SOURCE || n->kind == OSC) { if (n->start < 0) n->done = true; } held.erase(U(env, a[0])); } return nullptr; }
FN(connect) { ARGS(3); std::lock_guard<std::mutex> g(lock); auto x = node(env, a[0]), y = node(env, a[1]); const int p = I(env, a[2]); if (x && y) { auto& to = p < 0 ? y->in : y->p[p].in; if (std::find(to.begin(), to.end(), x) == to.end()) to.push_back(x); } return nullptr; }
FN(disconnect) { ARGS(2); std::lock_guard<std::mutex> g(lock); auto x = node(env, a[0]), y = node(env, a[1]); if (x && y) { auto cut = [&](std::vector<Ref>& v) { v.erase(std::remove(v.begin(), v.end(), x), v.end()); }; cut(y->in); for (auto& p : y->p) cut(p.in); } return nullptr; }
// param(node, index, type, value, time, constant): type 4 sets it now, 5 forgets what was planned from `time` on, 6 reads it
FN(param) {
  ARGS(6); std::lock_guard<std::mutex> g(lock); auto n = node(env, a[0]); if (!n) return mkd(env, 0); Param& p = n->p[U(env, a[1]) % 3]; const int t = I(env, a[2]); const float v = F(env, a[3]); const double at = D(env, a[4]);
  if (t == 6) return mkd(env, p.at(now)); if (t == 4) { p.events.clear(); p.value = v; return nullptr; }
  if (t == 5) { const float was = p.at(now); p.events.erase(std::remove_if(p.events.begin(), p.events.end(), [&](const Event& e) { return e.t >= at; }), p.events.end()); if (p.events.empty()) p.value = was; return nullptr; }
  Event e{t, v, std::max(at, t == 0 ? 0.0 : now), D(env, a[5])}; if (p.events.empty() && (t == 1 || t == 2)) p.from = now;
  p.events.insert(std::upper_bound(p.events.begin(), p.events.end(), e, [](const Event& x, const Event& y) { return x.t < y.t; }), e); return nullptr;
}
FN(clip) { ARGS(2); auto c = std::make_shared<Clip>(); c->rate = D(env, a[1]); uint32_t n = 0; napi_get_array_length(env, a[0], &n); for (uint32_t i = 0; i < n; i++) { napi_value e; napi_get_element(env, a[0], i, &e); Buf b(env, e); c->ch.emplace_back((float*)b.p, (float*)b.p + b.n / 4); } if (c->ch.empty() || c->ch[0].empty()) c->ch = {{0.f, 0.f}}; std::lock_guard<std::mutex> g(lock); clips[next] = c; return mku(env, next++); }
FN(dropClip) { ARGS(1); std::lock_guard<std::mutex> g(lock); clips.erase(U(env, a[0])); return nullptr; }
FN(play) { ARGS(5); std::lock_guard<std::mutex> g(lock); auto n = node(env, a[0]); if (!n) return nullptr; auto c = clips.find(U(env, a[1])); if (c != clips.end()) n->clip = c->second; n->loop = B(env, a[2]); n->start = std::max(now, D(env, a[3])); if (n->clip) n->pos = D(env, a[4]) * n->clip->rate; return nullptr; }
FN(stop) { ARGS(2); std::lock_guard<std::mutex> g(lock); if (auto n = node(env, a[0])) n->stop = std::max(now, D(env, a[1])); return nullptr; }
FN(place) { ARGS(4); std::lock_guard<std::mutex> g(lock); if (auto n = node(env, a[0])) for (int i = 0; i < 3; i++) n->dist[i] = F(env, a[i + 1]); return nullptr; }
FN(listen) { ARGS(1); Buf b(env, a[0]); std::lock_guard<std::mutex> g(lock); if (b.n >= 36) memcpy(ear, b.p, 36); return nullptr; }
// For tests: so many frames of what would be heard, with nothing playing them.
FN(rendered) { ARGS(1); const uint32_t n = U(env, a[0]); void* d; napi_value ab, r; napi_create_arraybuffer(env, n * 8, &d, &ab); render((float*)d, n); napi_create_typedarray(env, napi_float32_array, n * 2, ab, 0, &r); return r; }
FN(live) { std::lock_guard<std::mutex> g(lock); size_t n = 0; std::vector<Node*> todo{dest.get()}; while (!todo.empty()) { Node* x = todo.back(); todo.pop_back(); n++; for (auto& i : x->in) todo.push_back(i.get()); for (auto& p : x->p) for (auto& i : p.in) todo.push_back(i.get()); } return mku(env, n); }

struct Decode { std::vector<uint8_t> in; std::vector<float> pcm; uint32_t ch = 0, rate = 0; napi_deferred d; napi_async_work w; bool ok = false; };
FN(decode) {
  ARGS(1); Buf b(env, a[0]); auto* j = new Decode; j->in.assign(b.p, b.p + b.n); napi_value promise, name = mks(env, "decode"); napi_create_promise(env, &j->d, &promise);
  napi_create_async_work(env, nullptr, name, [](napi_env, void* p) {
    auto* j = (Decode*)p; ma_decoder_config c = ma_decoder_config_init(ma_format_f32, 0, 48000); ma_decoder dec; if (ma_decoder_init_memory(j->in.data(), j->in.size(), &c, &dec) != MA_SUCCESS) return;
    j->ch = dec.outputChannels; j->rate = dec.outputSampleRate; std::vector<float> part(4096 * j->ch); ma_uint64 got; while (ma_decoder_read_pcm_frames(&dec, part.data(), 4096, &got), got) j->pcm.insert(j->pcm.end(), part.begin(), part.begin() + got * j->ch); ma_decoder_uninit(&dec); j->ok = !j->pcm.empty();
  }, [](napi_env env, napi_status, void* p) {
    auto* j = (Decode*)p;
    if (!j->ok) { napi_value e; napi_create_error(env, nullptr, mks(env, "not a sound this can read"), &e); napi_reject_deferred(env, j->d, e); }
    else {
      napi_value o, l; napi_create_object(env, &o); napi_create_array(env, &l); const size_t n = j->pcm.size() / j->ch;
      for (uint32_t c = 0; c < j->ch; c++) { void* d; napi_value ab, t; napi_create_arraybuffer(env, n * 4, &d, &ab); for (size_t i = 0; i < n; i++) ((float*)d)[i] = j->pcm[i * j->ch + c]; napi_create_typedarray(env, napi_float32_array, n, ab, 0, &t); napi_set_element(env, l, c, t); }
      put(env, o, "channels", l); put(env, o, "rate", mku(env, j->rate)); napi_resolve_deferred(env, j->d, o);
    }
    napi_delete_async_work(env, j->w); delete j;
  }, j, &j->w); napi_queue_async_work(env, j->w); return promise;
}
void registerAudio(napi_env env, napi_value exports) {
  static const Fn all[] = {{"open", open}, {"time", time}, {"pause", pause}, {"create", create}, {"shape", shape}, {"letGo", letGo}, {"connect", connect}, {"disconnect", disconnect}, {"param", param}, {"clip", clip}, {"dropClip", dropClip}, {"play", play}, {"stop", stop}, {"place", place}, {"listen", listen}, {"rendered", rendered}, {"live", live}, {"decode", decode}};
  napi_value o; napi_create_object(env, &o); defineAll(env, o, all, sizeof all / sizeof *all); put(env, exports, "audio", o);
}
