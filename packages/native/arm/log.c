// The headset's log, on the screen.
#include <stdio.h>
#include <stdarg.h>
#include <stdlib.h>
int __android_log_print(int p,const char*t,const char*f,...){va_list a;va_start(a,f);fprintf(stderr,"[%s] ",t?t:"");vfprintf(stderr,f,a);fputc('\n',stderr);va_end(a);return 0;}
int __android_log_vprint(int p,const char*t,const char*f,va_list a){vfprintf(stderr,f,a);fputc('\n',stderr);return 0;}
int __android_log_write(int p,const char*t,const char*m){fprintf(stderr,"[%s] %s\n",t?t:"",m);return 0;}
void __android_log_assert(const char*c,const char*t,const char*f,...){fprintf(stderr,"ASSERT %s\n",c?c:"");abort();}
