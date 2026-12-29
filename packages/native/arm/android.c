// The package's own files, unpacked, and an input queue nothing comes in on.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct{char*d;long n,at;}A;
void*AAssetManager_open(void*m,const char*n,int mode){char p[600];snprintf(p,600,"%s/%s",getenv("KC_ASSETS"),n);FILE*f=fopen(p,"rb");if(!f)return 0;A*a=calloc(1,sizeof*a);fseek(f,0,2);a->n=ftell(f);rewind(f);a->d=malloc(a->n+1);fread(a->d,1,a->n,f);fclose(f);return a;}
long AAsset_getLength64(A*a){return a->n;} int AAsset_read(A*a,void*o,size_t n){long l=a->n-a->at;if((long)n<l)l=n;memcpy(o,a->d+a->at,l);a->at+=l;return l;} void AAsset_close(A*a){free(a->d);free(a);}
long AInputQueue_attachLooper(){return 0;} long AInputQueue_detachLooper(){return 0;} long AInputQueue_finishEvent(){return 0;} long AInputQueue_getEvent(){return -1;} long AInputQueue_preDispatchEvent(){return 0;} void*ALooper_forThread(){return 0;}
