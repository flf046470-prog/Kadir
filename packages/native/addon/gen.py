#!/usr/bin/env python3
"""Writes the WebGL2 calls that pass straight through to GLES: the C++ side and the JavaScript side of each, from one line.

  argument kinds: u uint, i int, f float, b bool, z byte offset; capitals are WebGL objects (o._ is the GL name);
                  L is a uniform's location (absent: -1)
"""
import re, sys
from pathlib import Path

CALLS = """
activeTexture u|attachShader PS|bindAttribLocation PuC|bindBuffer uB|bindRenderbuffer uR|bindTexture uT|bindSampler uY|bindVertexArray V
blendColor ffff|blendEquation u|blendEquationSeparate uu|blendFunc uu|blendFuncSeparate uuuu|clear u|clearColor ffff|clearDepth f:glClearDepthf
clearStencil i|colorMask bbbb|compileShader S|copyTexImage2D uiuiiiii|copyTexSubImage2D uiiiiiii|copyTexSubImage3D uiiiiiiii|copyBufferSubData uuzzz
cullFace u|depthFunc u|depthMask b|depthRange ff:glDepthRangef|detachShader PS|disable u|disableVertexAttribArray u|drawArrays uii|drawElements uiuz
drawArraysInstanced uiii|drawElementsInstanced uiuzi|drawRangeElements uuuiuz|enable u|enableVertexAttribArray u|finish|flush
framebufferRenderbuffer uuuR|framebufferTexture2D uuuTi|framebufferTextureLayer uuTii|frontFace u|generateMipmap u|hint uu|lineWidth f|linkProgram P
pixelStorei ui|polygonOffset ff|readBuffer u|renderbufferStorage uuii|renderbufferStorageMultisample uiuii|sampleCoverage fb|scissor iiii
stencilFunc uiu|stencilFuncSeparate uuiu|stencilMask u|stencilMaskSeparate uu|stencilOp uuu|stencilOpSeparate uuuu|texParameterf uuf|texParameteri uui
samplerParameteri Yui|samplerParameterf Yuf|texStorage2D uiuii|texStorage3D uiuiii|blitFramebuffer iiiiiiiiuu
uniform1f Lf|uniform2f Lff|uniform3f Lfff|uniform4f Lffff|uniform1i Li|uniform2i Lii|uniform3i Liii|uniform4i Liiii
uniform1ui Lu|uniform2ui Luu|uniform3ui Luuu|uniform4ui Luuuu|useProgram P|validateProgram P|vertexAttrib1f uf|vertexAttrib2f uff|vertexAttrib3f ufff
vertexAttrib4f uffff|vertexAttribI4i uiiii|vertexAttribI4ui uuuuu|vertexAttribDivisor uu|vertexAttribPointer uiubiz|vertexAttribIPointer uiuiz
viewport iiii|uniformBlockBinding Puu|bindBufferBase uuB|bindBufferRange uuBzz|beginQuery uQ|endQuery u|beginTransformFeedback u|endTransformFeedback
pauseTransformFeedback|resumeTransformFeedback|bindTransformFeedback uX|clearBufferfi uifi
getError >u|isEnabled u>b|checkFramebufferStatus u>u|getAttribLocation PC>i|getUniformBlockIndex PC>u|getFragDataLocation PC>i
isTexture T>b|isBuffer B>b|isProgram P>b|isShader S>b|isFramebuffer F>b|isRenderbuffer R>b|isVertexArray V>b
"""
CT = {'u': 'GLuint', 'i': 'GLint', 'f': 'GLfloat', 'b': 'GLboolean', 'z': 'GLintptr'}
out, reg, js = [], [], []
for spec in re.split(r'[|\n]', CALLS.strip()):
    m = re.match(r'^(\w+)\s*([A-Za-z]*)?(?::(\w+))?(?:>(\w))?$', spec.strip().replace(' >', '>').replace('>', '>', 1))
    if not m: sys.exit(f'bad line: {spec}')
    name, args, c, ret = m[1], m[2] or '', m[3] or 'gl' + m[1][0].upper() + m[1][1:], m[4]
    call, pre = [], ''
    for n, k in enumerate(args):
        if k == 'C': pre += f'  Str s{n}(env, a[{n}]);\n'; call.append(f's{n}.p')
        elif k == 'L': call.append(f'I(env, a[{n}])')
        elif k.isupper(): call.append(f'U(env, a[{n}])')
        elif k == 'z':
            p = f'Z(env, a[{n}])'
            call.append(f'(const void*){p}' if name.startswith(('draw', 'vertexAttrib')) else p)
        else: call.append(f'{k.upper()}(env, a[{n}])')
    body = f'{c}({", ".join(call)})'
    grab = f'  ARGS({len(args)});\n' if args else ''
    if ret: body = f'  return {"mkb" if ret == "b" else "mku" if ret == "u" else "mki"}(env, {body});\n'
    else: body = f'  {body};\n  return nullptr;\n'
    out.append(f'static napi_value g_{name}(napi_env env, napi_callback_info info) {{\n{grab}{pre}{body}}}')
    reg.append(f'  {{"{name}", g_{name}}},')
    ps = [f'a{n}' for n in range(len(args))]
    vals = [f'{p} === null ? -1 : {p}._' if k == 'L' else f'{p} ? {p}._ : 0' if k.isupper() and k != 'C' else p for p, k in zip(ps, args)]
    guard = 'if (a0 === null || a0 === undefined) return; ' if args.startswith('L') else ''
    if args.startswith('L'): vals[0] = 'a0._'
    js.append(f'  {name}({", ".join(ps)}) {{ {guard}{"return " if ret else ""}n.{name}({", ".join(vals)}); }}')
here = Path(__file__).parent
(here / 'gl_gen.inc').write_text('\n'.join(out) + '\nstatic const Fn kGenerated[] = {\n' + '\n'.join(reg) + '\n};\n')
dom = Path(sys.argv[1]).read_text()
const = {}
for iface in re.findall(r'interface (?:WebGL2?RenderingContext\w*|WEBGL_\w+|EXT_\w+|OES_\w+|KHR_\w+|OVR_\w+) [^{]*\{(.*?)\n\}', dom, re.S) + re.findall(r'interface (?:WebGL2?RenderingContext\w*)\s*(?:extends [^{]*)?\{(.*?)\n\}', dom, re.S):
    for k, v in re.findall(r'readonly ([A-Z][A-Z0-9_]+): (0x[0-9A-Fa-f]+|\d+);', iface): const[k] = int(v, 0)
if len(const) < 500: sys.exit(f'only {len(const)} constants')
(here.parent / 'host' / 'gl-gen.mjs').write_text(
    '// Written by addon/gen.py. Do not edit.\nexport const CONSTANTS = ' + '{' + ','.join(f'{k}:{v}' for k, v in const.items()) + '};\n'
    'export const passThrough = (n) => class {\n' + '\n'.join(js) + '\n};\n')
print(len(js), 'calls,', len(const), 'constants')
