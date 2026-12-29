/**
 * A `WebGL2RenderingContext` on the headset's own GLES driver. Straight calls are written by `addon/gen.py`; here is
 * what WebGL adds to them: objects instead of numbers, pictures as sources, rows turned over, and answers in the
 * shapes a page gets.
 */
import { CONSTANTS, passThrough } from './gl-gen.mjs';
import { pixelsOf } from './pictures.mjs';

class WebGLObject { constructor(id) { this._ = id; } }
class WebGLTexture extends WebGLObject {}
class WebGLBuffer extends WebGLObject {}
class WebGLFramebuffer extends WebGLObject {}
class WebGLRenderbuffer extends WebGLObject {}
class WebGLProgram extends WebGLObject {}
class WebGLShader extends WebGLObject {}
class WebGLVertexArrayObject extends WebGLObject {}
class WebGLSampler extends WebGLObject {}
class WebGLQuery extends WebGLObject {}
class WebGLSync extends WebGLObject {}
class WebGLTransformFeedback extends WebGLObject {}
class WebGLUniformLocation extends WebGLObject {}
const C = CONSTANTS;

/** What each WebGL extension is called in GLES, and the constants that come with it. `true`: part of GLES 3.2. */
const EXTENSIONS = {
  EXT_color_buffer_float: [true, {}],
  EXT_color_buffer_half_float: [true, { RGBA16F_EXT: 0x881a, RGB16F_EXT: 0x881b }],
  OES_texture_float_linear: [['GL_OES_texture_float_linear'], {}],
  EXT_float_blend: [['GL_EXT_float_blend'], {}],
  EXT_texture_filter_anisotropic: [['GL_EXT_texture_filter_anisotropic'], { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff }],
  WEBGL_compressed_texture_astc: [['GL_KHR_texture_compression_astc_ldr'], { ...astc(), getSupportedProfiles: () => ['ldr'] }],
  WEBGL_compressed_texture_etc: [true, { COMPRESSED_R11_EAC: 0x9270, COMPRESSED_SIGNED_R11_EAC: 0x9271, COMPRESSED_RG11_EAC: 0x9272, COMPRESSED_SIGNED_RG11_EAC: 0x9273, COMPRESSED_RGB8_ETC2: 0x9274, COMPRESSED_SRGB8_ETC2: 0x9275, COMPRESSED_RGB8_PUNCHTHROUGH_ALPHA1_ETC2: 0x9276, COMPRESSED_SRGB8_PUNCHTHROUGH_ALPHA1_ETC2: 0x9277, COMPRESSED_RGBA8_ETC2_EAC: 0x9278, COMPRESSED_SRGB8_ALPHA8_ETC2_EAC: 0x9279 }],
  WEBGL_compressed_texture_s3tc: [['GL_EXT_texture_compression_s3tc'], { COMPRESSED_RGB_S3TC_DXT1_EXT: 0x83f0, COMPRESSED_RGBA_S3TC_DXT1_EXT: 0x83f1, COMPRESSED_RGBA_S3TC_DXT3_EXT: 0x83f2, COMPRESSED_RGBA_S3TC_DXT5_EXT: 0x83f3 }],
  WEBGL_compressed_texture_s3tc_srgb: [['GL_EXT_texture_compression_s3tc_srgb'], { COMPRESSED_SRGB_S3TC_DXT1_EXT: 0x8c4c, COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT: 0x8c4d, COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT: 0x8c4e, COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT: 0x8c4f }],
  EXT_texture_compression_bptc: [['GL_EXT_texture_compression_bptc'], { COMPRESSED_RGBA_BPTC_UNORM_EXT: 0x8e8c, COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT: 0x8e8d, COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT: 0x8e8e, COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT: 0x8e8f }],
};
function astc() {
  const out = {};
  '4x4 5x4 5x5 6x5 6x6 8x5 8x6 8x8 10x5 10x6 10x8 10x10 12x10 12x12'.split(' ').forEach((size, i) => {
    out[`COMPRESSED_RGBA_ASTC_${size}_KHR`] = 0x93b0 + i;
    out[`COMPRESSED_SRGB8_ALPHA8_ASTC_${size}_KHR`] = 0x93d0 + i;
  });
  return out;
}

const INTS4 = new Set([C.VIEWPORT, C.SCISSOR_BOX]);
const FLOATS = new Map([[C.DEPTH_RANGE, 2], [C.ALIASED_LINE_WIDTH_RANGE, 2], [C.ALIASED_POINT_SIZE_RANGE, 2], [C.COLOR_CLEAR_VALUE, 4], [C.BLEND_COLOR, 4]]);
const BOOLS = new Set([C.BLEND, C.CULL_FACE, C.DEPTH_TEST, C.SCISSOR_TEST, C.STENCIL_TEST, C.POLYGON_OFFSET_FILL, C.DEPTH_WRITEMASK]);
const SHADER_BOOLS = new Set([C.COMPILE_STATUS, C.LINK_STATUS, C.DELETE_STATUS, C.VALIDATE_STATUS]);

export function createContext(native, canvas) {
  const n = native.gl;
  n.open();
  const has = new Set(n.getString(0x1f03).split(' '));  // GL_EXTENSIONS, which WebGL has no name for
  if (has.size < 2) throw new Error('the driver names no extensions');
  const Straight = passThrough(n);

  class WebGL2RenderingContext extends Straight {
    canvas = canvas;
    /** The framebuffer the script last bound, by target: the headset's changes under it every frame (`rebind`). */
    bound = new Map();
    flip = false; premultiply = false;
    exts = new Map();
    get drawingBufferWidth() { return canvas.width; }
    get drawingBufferHeight() { return canvas.height; }
    drawingBufferColorSpace = 'srgb'; unpackColorSpace = 'srgb';

    getContextAttributes() { return { alpha: false, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false, xrCompatible: true }; }
    makeXRCompatible() { return Promise.resolve(); }
    isContextLost() { return false; }
    getSupportedExtensions() { return [...Object.keys(EXTENSIONS), 'WEBGL_multi_draw'].filter((name) => this.getExtension(name)); }
    /** Looped in the addon (`multiDraw`): not the driver's, so it is there on every headset. */
    many = {
      multiDrawArraysWEBGL: (mode, starts, so, counts, co, n2) => n.multiDraw(mode, 0, ints(counts, co), ints(starts, so), n2, null),
      multiDrawElementsWEBGL: (mode, counts, co, type, offsets, oo, n2) => n.multiDraw(mode, type, ints(counts, co), ints(offsets, oo), n2, null),
      multiDrawArraysInstancedWEBGL: (mode, starts, so, counts, co, times, to, n2) => n.multiDraw(mode, 0, ints(counts, co), ints(starts, so), n2, ints(times, to)),
      multiDrawElementsInstancedWEBGL: (mode, counts, co, type, offsets, oo, times, to, n2) => n.multiDraw(mode, type, ints(counts, co), ints(offsets, oo), n2, ints(times, to)),
    };
    getExtension(name) {
      if (name === 'WEBGL_multi_draw') return this.many;
      if (!this.exts.has(name)) {
        const [needs, constants] = EXTENSIONS[name] ?? [[], null];
        this.exts.set(name, constants && (needs === true || needs.some((x) => has.has(x))) ? constants : null);
      }
      return this.exts.get(name);
    }

    getParameter(name) {
      switch (name) {
        case C.VERSION: return 'WebGL 2.0 (native)';
        case C.SHADING_LANGUAGE_VERSION: return 'WebGL GLSL ES 3.00 (native)';
        case C.VENDOR: case C.RENDERER: return n.getString(name);
        case C.UNPACK_FLIP_Y_WEBGL: return this.flip;
        case C.UNPACK_PREMULTIPLY_ALPHA_WEBGL: return this.premultiply;
        case C.MAX_VIEWPORT_DIMS: return new Int32Array(n.getInts(name, 2));
        case C.COLOR_WRITEMASK: return n.getInts(name, 4).map(Boolean);
        case C.FRAMEBUFFER_BINDING: return this.bound.get(C.DRAW_FRAMEBUFFER) ?? null;
        case C.READ_FRAMEBUFFER_BINDING: return this.bound.get(C.READ_FRAMEBUFFER) ?? null;
        case 0x84ff: return n.getFloats(name, 1)[0];
        default:
      }
      if (INTS4.has(name)) return new Int32Array(n.getInts(name, 4));
      if (FLOATS.has(name)) return new Float32Array(n.getFloats(name, FLOATS.get(name)));
      const [value] = n.getInts(name, 1);
      return BOOLS.has(name) ? value !== 0 : value;
    }
    getIndexedParameter(name) { return n.getInts(name, 1)[0]; }

    createTexture() { return new WebGLTexture(n.createTexture()); }
    createBuffer() { return new WebGLBuffer(n.createBuffer()); }
    createFramebuffer() { return new WebGLFramebuffer(n.createFramebuffer()); }
    createRenderbuffer() { return new WebGLRenderbuffer(n.createRenderbuffer()); }
    createVertexArray() { return new WebGLVertexArrayObject(n.createVertexArray()); }
    createSampler() { return new WebGLSampler(n.createSampler()); }
    createQuery() { return new WebGLQuery(n.createQuery()); }
    createTransformFeedback() { return new WebGLTransformFeedback(n.createTransformFeedback()); }
    createProgram() { return new WebGLProgram(n.createProgram()); }
    createShader(type) { return new WebGLShader(n.createShader(type)); }

    /** The headset's picture is another one each frame, behind one object: what was bound to the last is bound to this. */
    rebind(framebuffer) { for (const [target, to] of this.bound) if (to === framebuffer) n.bindFramebuffer(target, to._, true); }
    bindFramebuffer(target, framebuffer) {
      if (target !== C.READ_FRAMEBUFFER) this.bound.set(C.DRAW_FRAMEBUFFER, framebuffer);
      if (target !== C.DRAW_FRAMEBUFFER) this.bound.set(C.READ_FRAMEBUFFER, framebuffer);
      n.bindFramebuffer(target, framebuffer ? framebuffer._ : 0, framebuffer?.headset === true);
    }

    shaderSource(shader, source) {
      // Without the extension three.js's shaders take the draw's number from a uniform, `_gl_DrawID`, which `multiDraw` sets.
      shader.source = source;
      n.shaderSource(shader._, source.replace(/#extension GL_ANGLE_multi_draw\s*:\s*\w+/, ''));
    }
    getShaderSource(shader) { return shader.source; }
    getShaderInfoLog(shader) { return n.getShaderInfoLog(shader._); }
    getProgramInfoLog(program) { return n.getProgramInfoLog(program._); }
    getShaderParameter(shader, name) { const v = n.getShaderParameter(shader._, name); return SHADER_BOOLS.has(name) ? v !== 0 : v; }
    getProgramParameter(program, name) { const v = n.getProgramParameter(program._, name); return SHADER_BOOLS.has(name) ? v !== 0 : v; }
    getUniformLocation(program, name) { const at = n.getUniformLocation(program._, name); return at < 0 ? null : new WebGLUniformLocation(at); }
    getActiveUniform(program, i) { return n.getActiveUniform(program._, i); }
    getActiveAttrib(program, i) { return n.getActiveAttrib(program._, i); }
    getActiveUniformBlockParameter(program, i, name) { return n.getActiveUniformBlockParameter(program._, i, name); }
    getActiveUniformBlockName(program, i) { return n.getActiveUniformBlockName(program._, i); }
    getShaderPrecisionFormat(shader, precision) { return n.getShaderPrecisionFormat(shader, precision); }
    getQueryParameter(query, name) { const v = n.getQueryParameter(query._, name); return name === C.QUERY_RESULT_AVAILABLE ? v !== 0 : v; }

    pixelStorei(name, value) {
      if (name === C.UNPACK_FLIP_Y_WEBGL) this.flip = Boolean(value);
      else if (name === C.UNPACK_PREMULTIPLY_ALPHA_WEBGL) this.premultiply = Boolean(value);
      else if (name !== C.UNPACK_COLORSPACE_CONVERSION_WEBGL) n.pixelStorei(name, value);
    }
    /** Bytes ready for GLES. An `ImageBitmap` was turned when it was made, and WebGL leaves it alone. */
    ready(data, height, picture) {
      if (picture?.bitmap || (!this.flip && !this.premultiply) || !data || typeof data === 'number') return data;
      return n.prepare(data, height, this.flip, this.premultiply && Boolean(picture));
    }
    /** A picture's bytes for the format it is going up in: they come as RGBA. */
    picture(source, format, type) {
      const p = pixelsOf(source);
      if (format === C.RGBA && type === C.UNSIGNED_BYTE) return [p.width, p.height, this.ready(p.data, p.height, p)];
      throw new Error(`a picture as format ${format} type ${type} is not something this can upload`);
    }
    texImage2D(target, level, internal, a, b, c, d, e, f, offset) {
      if (d === undefined) { const [w, h, data] = this.picture(c, a, b); n.texImage2D(target, level, internal, w, h, 0, a, b, data); return; }
      const picture = f !== null && typeof f === 'object' && !ArrayBuffer.isView(f);
      n.texImage2D(target, level, internal, a, b, c, d, e, picture ? this.picture(f, d, e)[2] : this.ready(from(f, offset), b));
    }
    texSubImage2D(target, level, x, y, a, b, c, d, e, offset) {
      if (d === undefined) { const [w, h, data] = this.picture(c, a, b); n.texSubImage2D(target, level, x, y, w, h, a, b, data); return; }
      const picture = e !== null && typeof e === 'object' && !ArrayBuffer.isView(e);
      n.texSubImage2D(target, level, x, y, a, b, c, d, picture ? this.picture(e, c, d)[2] : this.ready(from(e, offset), b));
    }
    texImage3D(target, level, internal, w, h, depth, border, format, type, data, offset) { n.texImage3D(target, level, internal, w, h, depth, border, format, type, from(data, offset)); }
    texSubImage3D(target, level, x, y, z, w, h, depth, format, type, data, offset) {
      const picture = data !== null && typeof data === 'object' && !ArrayBuffer.isView(data);
      n.texSubImage3D(target, level, x, y, z, w, h, depth, format, type, picture ? this.picture(data, format, type)[2] : from(data, offset));
    }
    compressedTexImage2D(target, level, internal, w, h, border, data) { n.compressedTexImage2D(target, level, internal, w, h, border, data); }
    compressedTexSubImage2D(target, level, x, y, w, h, format, data) { n.compressedTexSubImage2D(target, level, x, y, w, h, format, data); }
    compressedTexImage3D(target, level, internal, w, h, depth, border, data) { n.compressedTexImage3D(target, level, internal, w, h, depth, border, data); }
    compressedTexSubImage3D(target, level, x, y, z, w, h, depth, format, data) { n.compressedTexSubImage3D(target, level, x, y, z, w, h, depth, format, data); }
    readPixels(x, y, w, h, format, type, data, offset) { n.readPixels(x, y, w, h, format, type, from(data, offset)); }

    bufferData(target, data, usage, offset, length) { n.bufferData(target, data, usage, offset ?? 0, length ?? 0); }
    bufferSubData(target, at, data, offset, length) { n.bufferSubData(target, at, data, offset ?? 0, length ?? 0); }
    getBufferSubData(target, at, data, offset) { n.getBufferSubData(target, at, from(data, offset)); }
    drawBuffers(list) { n.drawBuffers(list); }
    invalidateFramebuffer(target, list) { n.invalidateFramebuffer(target, list); }
    clearBufferfv(buffer, i, data) { n.clearBuffer(0, buffer, i, new Float32Array(data)); }
    clearBufferiv(buffer, i, data) { n.clearBuffer(1, buffer, i, new Int32Array(data)); }
    clearBufferuiv(buffer, i, data) { n.clearBuffer(2, buffer, i, new Uint32Array(data)); }
    transformFeedbackVaryings(program, names, mode) { n.transformFeedbackVaryings(program._, names, mode); }
    fenceSync(condition, flags) { return new WebGLSync(n.fenceSync(condition, flags)); }
    clientWaitSync(sync, flags, timeout) { return n.clientWaitSync(sync._, flags, timeout); }
    getSyncParameter(sync, name) { return n.getSyncParameter(sync._, name); }
    deleteSync(sync) { if (sync) n.deleteSync(sync._); }
  }

  const proto = WebGL2RenderingContext.prototype;
  Object.assign(proto, CONSTANTS); Object.assign(WebGL2RenderingContext, CONSTANTS);
  for (const kind of ['Texture', 'Buffer', 'Framebuffer', 'Renderbuffer', 'VertexArray', 'Sampler', 'Query', 'TransformFeedback', 'Program', 'Shader']) {
    proto[`delete${kind}`] = function (object) { if (object && object._) { n[`delete${kind}`](object._); object._ = 0; } };
  }
  const as = (Type) => (data) => (data instanceof Type ? data : new Type(data));
  for (const [suffix, base, Type] of [['fv', 0, Float32Array], ['iv', 10, Int32Array], ['uiv', 20, Uint32Array]]) {
    const typed = as(Type);
    for (let c = 1; c <= 4; c++) proto[`uniform${c}${suffix}`] = function (at, data, from, length) { if (at) n.uniformv(base + c, at._, typed(data), from ?? 0, length ?? 0); };
  }
  const floats = as(Float32Array);
  for (const [name, k] of [['2', 22], ['3', 33], ['4', 44], ['2x3', 23], ['3x2', 32], ['2x4', 24], ['4x2', 42], ['3x4', 34], ['4x3', 43]]) proto[`uniformMatrix${name}fv`] = function (at, transpose, data) { if (at) n.uniformm(k, at._, transpose, floats(data)); };
  for (let c = 1; c <= 4; c++) proto[`vertexAttrib${c}fv`] = function (i, data) { this[`vertexAttrib${c}f`](i, ...data); };

  Object.assign(globalThis, { WebGL2RenderingContext, WebGLTexture, WebGLBuffer, WebGLFramebuffer, WebGLRenderbuffer, WebGLProgram, WebGLShader, WebGLVertexArrayObject, WebGLUniformLocation });
  return new WebGL2RenderingContext();
}

const ints = (list, at) => { const l = list instanceof Int32Array ? list : new Int32Array(list); return at ? l.subarray(at) : l; };
/** `data` from its `offset`th element on. */
function from(data, offset) { return offset && data && typeof data === 'object' ? data.subarray(offset) : data ?? 0; }
export { WebGLFramebuffer };
