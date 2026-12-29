// One display with one way of drawing on it.
#include <dlfcn.h>
#include <stddef.h>
void*eglGetDisplay(){return (void*)1;} unsigned eglInitialize(void*d,int*a,int*b){if(a)*a=1;if(b)*b=5;return 1;} unsigned eglBindAPI(){return 1;} unsigned eglChooseConfig(void*d,const int*w,void**c,int n,int*o){c[0]=(void*)1;*o=1;return 1;}
unsigned eglGetConfigAttrib(void*d,void*c,int a,int*v){*v=a==0x3024?8:0;return 1;} void*eglCreateContext(){return (void*)1;} void*eglCreatePbufferSurface(){return (void*)1;} unsigned eglMakeCurrent(){return 1;}
static void nothing(){} void*eglGetProcAddress(const char*n){void*p=dlsym(RTLD_DEFAULT,n);return p?p:(void*)nothing;}
