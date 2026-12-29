// A graphics chip that draws nothing: it answers the way an Adreno does and holds what it is sent to the sizes it should
// have. For `scripts/check-quest-native.mjs`; what a picture looks like is `check:native`'s business.
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <stdint.h>
typedef unsigned u; int kcDraws=0; long kcTris=0; static u next=1; static int astc=0,bad=0,etc=0;
#define GEN(n) void n(int c,u*o){for(int i=0;i<c;i++)o[i]=next++;}
long glActiveTexture(){return 0;}
long glBeginQuery(){return 0;}
long glBeginTransformFeedback(){return 0;}
long glBindAttribLocation(){return 0;}
long glBindBuffer(){return 0;}
long glBindBufferBase(){return 0;}
long glBindBufferRange(){return 0;}
long glBindFramebuffer(){return 0;}
long glBindRenderbuffer(){return 0;}
long glBindSampler(){return 0;}
long glBindTexture(){return 0;}
long glBindTransformFeedback(){return 0;}
long glBindVertexArray(){return 0;}
long glBlendColor(){return 0;}
long glBlendEquation(){return 0;}
long glBlendEquationSeparate(){return 0;}
long glBlendFunc(){return 0;}
long glBlendFuncSeparate(){return 0;}
long glBlitFramebuffer(){return 0;}
long glBufferData(){return 0;}
long glBufferSubData(){return 0;}
long glClear(){return 0;}
long glClearBufferfi(){return 0;}
long glClearBufferfv(){return 0;}
long glClearBufferiv(){return 0;}
long glClearBufferuiv(){return 0;}
long glClearColor(){return 0;}
long glClearDepthf(){return 0;}
long glClearStencil(){return 0;}
long glColorMask(){return 0;}
long glCompileShader(){return 0;}
long glCompressedTexImage3D(){return 0;}
long glCompressedTexSubImage3D(){return 0;}
long glCopyBufferSubData(){return 0;}
long glCopyTexImage2D(){return 0;}
long glCopyTexSubImage2D(){return 0;}
long glCopyTexSubImage3D(){return 0;}
long glCullFace(){return 0;}
long glDeleteBuffers(){return 0;}
long glDeleteFramebuffers(){return 0;}
long glDeleteProgram(){return 0;}
long glDeleteQueries(){return 0;}
long glDeleteRenderbuffers(){return 0;}
long glDeleteSamplers(){return 0;}
long glDeleteShader(){return 0;}
long glDeleteSync(){return 0;}
long glDeleteTextures(){return 0;}
long glDeleteTransformFeedbacks(){return 0;}
long glDeleteVertexArrays(){return 0;}
long glDepthFunc(){return 0;}
long glDepthMask(){return 0;}
long glDepthRangef(){return 0;}
long glDetachShader(){return 0;}
long glDisable(){return 0;}
long glDisableVertexAttribArray(){return 0;}
long glDrawBuffers(){return 0;}
long glEnable(){return 0;}
long glEnableVertexAttribArray(){return 0;}
long glEndQuery(){return 0;}
long glEndTransformFeedback(){return 0;}
long glFinish(){return 0;}
long glFlush(){return 0;}
long glFramebufferRenderbuffer(){return 0;}
long glFramebufferTexture2D(){return 0;}
long glFramebufferTextureLayer(){return 0;}
long glFrontFace(){return 0;}
GEN(glGenBuffers)
GEN(glGenFramebuffers)
GEN(glGenQueries)
GEN(glGenRenderbuffers)
GEN(glGenSamplers)
GEN(glGenTextures)
GEN(glGenTransformFeedbacks)
GEN(glGenVertexArrays)
long glGenerateMipmap(){return 0;}
long glGetActiveUniformBlockName(){return 0;}
long glGetActiveUniformBlockiv(){return 0;}
long glGetError(){return 0;}
long glGetFragDataLocation(){return 0;}
long glGetUniformBlockIndex(){return 0;}
long glHint(){return 0;}
long glInvalidateFramebuffer(){return 0;}
long glIsBuffer(){return 0;}
long glIsFramebuffer(){return 0;}
long glIsProgram(){return 0;}
long glIsRenderbuffer(){return 0;}
long glIsShader(){return 0;}
long glIsTexture(){return 0;}
long glIsVertexArray(){return 0;}
long glLineWidth(){return 0;}
long glLinkProgram(){return 0;}
long glPauseTransformFeedback(){return 0;}
long glPixelStorei(){return 0;}
long glPolygonOffset(){return 0;}
long glReadBuffer(){return 0;}
long glRenderbufferStorage(){return 0;}
long glRenderbufferStorageMultisample(){return 0;}
long glResumeTransformFeedback(){return 0;}
long glSampleCoverage(){return 0;}
long glSamplerParameterf(){return 0;}
long glSamplerParameteri(){return 0;}
long glScissor(){return 0;}
long glStencilFunc(){return 0;}
long glStencilFuncSeparate(){return 0;}
long glStencilMask(){return 0;}
long glStencilMaskSeparate(){return 0;}
long glStencilOp(){return 0;}
long glStencilOpSeparate(){return 0;}
long glTexImage2D(){return 0;}
long glTexImage3D(){return 0;}
long glTexParameterf(){return 0;}
long glTexParameteri(){return 0;}
long glTexStorage3D(){return 0;}
long glTexSubImage2D(){return 0;}
long glTexSubImage3D(){return 0;}
long glTransformFeedbackVaryings(){return 0;}
long glUniform1f(){return 0;}
long glUniform1fv(){return 0;}
long glUniform1i(){return 0;}
long glUniform1iv(){return 0;}
long glUniform1ui(){return 0;}
long glUniform1uiv(){return 0;}
long glUniform2f(){return 0;}
long glUniform2fv(){return 0;}
long glUniform2i(){return 0;}
long glUniform2iv(){return 0;}
long glUniform2ui(){return 0;}
long glUniform2uiv(){return 0;}
long glUniform3f(){return 0;}
long glUniform3fv(){return 0;}
long glUniform3i(){return 0;}
long glUniform3iv(){return 0;}
long glUniform3ui(){return 0;}
long glUniform3uiv(){return 0;}
long glUniform4f(){return 0;}
long glUniform4fv(){return 0;}
long glUniform4i(){return 0;}
long glUniform4iv(){return 0;}
long glUniform4ui(){return 0;}
long glUniform4uiv(){return 0;}
long glUniformBlockBinding(){return 0;}
long glUniformMatrix2fv(){return 0;}
long glUniformMatrix2x3fv(){return 0;}
long glUniformMatrix2x4fv(){return 0;}
long glUniformMatrix3fv(){return 0;}
long glUniformMatrix3x2fv(){return 0;}
long glUniformMatrix3x4fv(){return 0;}
long glUniformMatrix4fv(){return 0;}
long glUniformMatrix4x2fv(){return 0;}
long glUniformMatrix4x3fv(){return 0;}
long glValidateProgram(){return 0;}
long glVertexAttrib1f(){return 0;}
long glVertexAttrib2f(){return 0;}
long glVertexAttrib3f(){return 0;}
long glVertexAttrib4f(){return 0;}
long glVertexAttribDivisor(){return 0;}
long glVertexAttribI4i(){return 0;}
long glVertexAttribI4ui(){return 0;}
long glVertexAttribIPointer(){return 0;}
long glVertexAttribPointer(){return 0;}
long glViewport(){return 0;}

u glCreateProgram(){return next++;} static int shaders=0; int kcShaders(){return shaders;} u glCreateShader(u t){shaders++;return next++;}
u glCheckFramebufferStatus(u t){return 0x8CD5;} u glClientWaitSync(){return 0x911A;} void*glFenceSync(){return (void*)8;}
void glGetFloatv(u n,float*o){o[0]=16;if(n==0x846E||n==0x846D){o[1]=16;}} 
void glGetIntegerv(u n,int*o){*o=0;switch(n){case 0xD33:*o=8192;break;case 0x8D57:*o=4;break;case 0x8872:case 0x8B4C:*o=64;break;case 0x8B4D:*o=96;break;case 0x8869:*o=32;break;case 0x851C:*o=8192;break;case 0x84E8:*o=8192;break;case 0x8073:case 0x88FF:*o=2048;break;case 0xD3A:o[0]=o[1]=8192;break;case 0x8B49:case 0x8B4A:*o=4096;break;case 0x8DFB:case 0x8DFD:*o=256;break;case 0x8DFC:*o=31;break;case 0x8A2F:*o=72;break;case 0x8A30:*o=65536;break;case 0x8CDF:case 0x8824:*o=8;break;case 0xBA2:case 0xC10:o[0]=o[1]=0;o[2]=o[3]=8;}}
void glGetShaderiv(u p,u n,int*o){*o=n==0x8B81;}
const char*glGetString(u n){switch(n){case 0x1F00:return "Qualcomm";case 0x1F01:return "Adreno (TM) 740 [made up]";case 0x1F02:return "OpenGL ES 3.2 V@0 [made up]";case 0x8B8C:return "OpenGL ES GLSL ES 3.20";case 0x1F03:return "GL_KHR_texture_compression_astc_ldr GL_EXT_texture_filter_anisotropic GL_EXT_sRGB_write_control GL_EXT_multisampled_render_to_texture GL_EXT_multisampled_render_to_texture2 GL_EXT_color_buffer_float GL_EXT_color_buffer_half_float GL_OES_texture_float_linear GL_EXT_disjoint_timer_query GL_OVR_multiview2";}return "";}
void glGetSynciv(void*s,u n,int c,int*l,int*v){*v=0x9119;} int glGetAttribLocation(){return 0;} void glGetQueryObjectuiv(u a,u b,u*o){*o=1;}
void glGetShaderPrecisionFormat(u a,u b,int*r,int*p){r[0]=r[1]=127;*p=23;} void*glMapBufferRange(u t,long o,long n,u a){static char*b;static long m;if(n>m){free(b);b=calloc(1,m=n);}return b;} unsigned char glUnmapBuffer(){return 1;}
void glReadPixels(int x,int y,int w,int h,u f,u t,unsigned char*o){for(long i=0;i<(long)w*h;i++){o[i*4]=i*7;o[i*4+1]=i>>3;o[i*4+2]=i%251;o[i*4+3]=255;}}
void glDrawArrays(u m,int f,int c){kcDraws++;kcTris+=c/3;} void glDrawArraysInstanced(u m,int f,int c,int n){kcDraws++;kcTris+=(long)c/3*n;}
void glDrawElements(u m,int c,u t,void*p){kcDraws++;kcTris+=c/3;} void glDrawElementsInstanced(u m,int c,u t,void*p,int n){kcDraws++;kcTris+=(long)c/3*n;} void glDrawRangeElements(u m,u a,u b,int c,u t,void*p){kcDraws++;kcTris+=c/3;}
static int blocks[][2]={{4,4},{5,4},{5,5},{6,5},{6,6},{8,5},{8,6},{8,8},{10,5},{10,6},{10,8},{10,10},{12,10},{12,12}};
static void comp(u f,int w,int h,int n){int i=f>=0x93D0?f-0x93D0:f-0x93B0; if(f>=0x9270&&f<=0x9279){int s=(f==0x9278||f==0x9279||f==0x9272||f==0x9273)?16:8;int want=((w+3)/4)*((h+3)/4)*s;etc++;astc++;if(want!=n)fprintf(stderr,"GL WRONG ETC size %d wanted %d %x\n",n,want,f);return;} if(i<0||i>13){fprintf(stderr,"GL WRONG not ASTC format %x\n",f);return;} int want=((w+blocks[i][0]-1)/blocks[i][0])*((h+blocks[i][1]-1)/blocks[i][1])*16; astc++; if(want!=n){bad++;fprintf(stderr,"GL WRONG ASTC size %d wanted %d\n",n,want);}}
int kcAstc(){return astc;} void glCompressedTexImage2D(u t,int l,u f,int w,int h,int b,int n,void*d){comp(f,w,h,n);} void glCompressedTexSubImage2D(u t,int l,int x,int y,int w,int h,u f,int n,void*d){comp(f,w,h,n);}
void glTexStorage2D(){} void glGetProgramInfoLog(u p,int m,int*l,char*o){if(l)*l=0;if(m)*o=0;} void glGetShaderInfoLog(u p,int m,int*l,char*o){if(l)*l=0;if(m)*o=0;} void glGetActiveAttrib(){} void glUseProgram(){} int glIsEnabled(){return 0;}

// Only what a picture is read through is said to be in a program, enough for the game to send its pictures over; and all of it,
// #ifdef or not, which is why this chip says it takes 64 at once where an Adreno takes 16.
static char*src[8192]; static char*names[8192][64]; static int types[8192][64], count[8192];
void glShaderSource(u s,int n,char**t,int*l){long m=1;for(int i=0;i<n;i++)m+=l&&l[i]>=0?l[i]:strlen(t[i]);char*b=calloc(1,m);for(int i=0;i<n;i++)strncat(b,t[i],l&&l[i]>=0?l[i]:strlen(t[i]));if(s<8192)src[s]=b;}
void glAttachShader(u p,u s){if(p>=8192||s>=8192||!src[s])return;for(char*c=src[s];(c=strstr(c,"uniform "));c+=8){char a[32],b[32],d[64];if(sscanf(c+8,"%31s",a)!=1)continue;char*q=c+8;if(!strcmp(a,"highp")||!strcmp(a,"mediump")||!strcmp(a,"lowp"))q+=strlen(a)+1;if(sscanf(q,"%31s %63[A-Za-z0-9_]%31[;]",b,d,a)!=3)continue;int t=!strcmp(b,"sampler2D")?0x8B5E:!strcmp(b,"samplerCube")?0x8B60:!strcmp(b,"sampler2DArray")?0x8DC1:0;if(!t||count[p]>=64)continue;int k=0;for(;k<count[p];k++)if(!strcmp(names[p][k],d))break;if(k==count[p]){names[p][k]=strdup(d);types[p][k]=t;count[p]++;}}}
void glGetProgramiv(u p,u n,int*o){*o=n==0x8B82||n==0x8B80||n==0x8B83?1:n==0x8B86&&p<8192?count[p]:n==0x8B87?64:0;}
void glGetActiveUniform(u p,u i,int m,int*l,int*z,u*t,char*o){strcpy(o,names[p][i]);if(l)*l=strlen(o);*z=1;*t=types[p][i];}
int glGetUniformLocation(u p,const char*n){for(int k=0;p<8192&&k<count[p];k++)if(!strcmp(names[p][k],n))return k;return -1;}
