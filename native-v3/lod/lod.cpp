#include <jni.h>
#include "meshoptimizer.h"
#include <sys/mman.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <vector>
#include <string>
struct Mapping {
 int fd=-1; size_t size=0; void* address=MAP_FAILED;
 explicit Mapping(const char* path) {
  fd=open(path,O_RDONLY); if(fd<0)throw std::runtime_error("open");
  struct stat st{}; if(fstat(fd,&st)!=0||st.st_size<=0||st.st_size>150000000){close(fd);fd=-1;throw std::runtime_error("size");}
  size=size_t(st.st_size);address=mmap(nullptr,size,PROT_READ,MAP_PRIVATE,fd,0);
  if(address==MAP_FAILED){close(fd);fd=-1;throw std::runtime_error("map");}
 }
 ~Mapping(){if(address!=MAP_FAILED)munmap(address,size);if(fd>=0)close(fd);}
 const void* region(jlong offset,size_t n) const {
  if(offset<0||offset%4!=0||uint64_t(offset)>size||n>size-size_t(offset))throw std::runtime_error("range");
  return static_cast<const char*>(address)+offset;
 }
};
struct Utf {
 JNIEnv* env; jstring str;const char* value;
 Utf(JNIEnv* e,jstring s):env(e),str(s),value(e->GetStringUTFChars(s,nullptr)){if(!value)throw std::runtime_error("string");}
 ~Utf(){env->ReleaseStringUTFChars(str,value);}
};
template<class T> void write(const std::string& path,const std::vector<T>& data){
 std::ofstream f(path,std::ios::binary|std::ios::trunc);f.write(reinterpret_cast<const char*>(data.data()),data.size()*sizeof(T));if(!f)throw std::runtime_error("write");
}
extern "C" JNIEXPORT jstring JNICALL Java_com_starling_filament_ModelLod_simplify(JNIEnv* env,jobject,jstring input,jstring folder,jlong pOff,jlong nOff,jlong uvOff,jlong iOff,jint vc,jint ic,jdouble ratio,jdouble maxError){
 try{
  Utf path(env,input),dir(env,folder);Mapping mapped(path.value);
  if(vc<3||vc>3000000||ic<3||ic>15000000||ic%3||!std::isfinite(ratio)||ratio<.35||ratio>.8||!std::isfinite(maxError)||maxError<.0001||maxError>.004)throw std::runtime_error("limits");
  size_t vertices=vc,count=ic;
  auto* pos=static_cast<const float*>(mapped.region(pOff,vertices*12));
  auto* normal=static_cast<const float*>(mapped.region(nOff,vertices*12));
  auto* uv=static_cast<const float*>(mapped.region(uvOff,vertices*8));
  auto* idx=static_cast<const unsigned int*>(mapped.region(iOff,count*4));
  for(size_t i=0;i<count;i++)if(idx[i]>=vertices)throw std::runtime_error("index");
  std::vector<float> attributes(vertices*5);
  for(size_t i=0;i<vertices;i++){
   for(int k=0;k<3;k++){if(!std::isfinite(pos[i*3+k])||!std::isfinite(normal[i*3+k]))throw std::runtime_error("nonfinite");attributes[i*5+k]=normal[i*3+k];}
   for(int k=0;k<2;k++){if(!std::isfinite(uv[i*2+k]))throw std::runtime_error("nonfinite uv");attributes[i*5+3+k]=uv[i*2+k];}
  }
  const float weights[5]={.08f,.08f,.08f,.35f,.35f};
  std::vector<unsigned int> out(count);
  float error=0;
  const size_t goal=std::max<size_t>(3,size_t(count*ratio)/3*3);
  size_t reduced=meshopt_simplifyWithAttributes(out.data(),idx,count,pos,vertices,12,attributes.data(),20,weights,5,nullptr,goal,float(maxError),meshopt_SimplifyLockBorder,&error);
  if(reduced<3||reduced%3||reduced>count||double(reduced)/count>.85||!std::isfinite(error)||error>maxError+1e-6)throw std::runtime_error("quality or reduction threshold");
  std::vector<float>().swap(attributes);
  out.resize(reduced);meshopt_optimizeVertexCache(out.data(),out.data(),reduced,vertices);
  std::vector<unsigned int> remap(vertices,UINT32_MAX);
  size_t compact=meshopt_optimizeVertexFetchRemap(remap.data(),out.data(),reduced,vertices);
  if(compact<3||compact>vertices)throw std::runtime_error("remap");
  std::vector<float> p(compact*3),n(compact*3),t(compact*2);
  for(size_t i=0;i<vertices;i++){
   unsigned j=remap[i];if(j==UINT32_MAX)continue;if(j>=compact)throw std::runtime_error("remap bounds");
   std::copy_n(pos+i*3,3,p.data()+j*3);std::copy_n(normal+i*3,3,n.data()+j*3);std::copy_n(uv+i*2,2,t.data()+j*2);
  }
  for(auto& index:out){index=remap[index];if(index>=compact)throw std::runtime_error("remapped index");}
  std::string root(dir.value);
  write(root+"/position.bin",p);write(root+"/normal.bin",n);write(root+"/uv.bin",t);write(root+"/index.bin",out);
  std::ostringstream js;js<<std::setprecision(9)<<"{\"vertices\":"<<compact<<",\"indices\":"<<reduced<<",\"error\":"<<error;
  auto bounds=[&](const char* name,const std::vector<float>& v,int stride){
   js<<",\""<<name<<"Min\":[";
   for(int k=0;k<stride;k++){float a=std::numeric_limits<float>::infinity();for(size_t i=k;i<v.size();i+=stride)a=std::min(a,v[i]);if(k)js<<",";js<<a;}js<<"],\""<<name<<"Max\":[";
   for(int k=0;k<stride;k++){float a=-std::numeric_limits<float>::infinity();for(size_t i=k;i<v.size();i+=stride)a=std::max(a,v[i]);if(k)js<<",";js<<a;}js<<"]";
  };
  bounds("p",p,3);bounds("n",n,3);bounds("uv",t,2);js<<"}";
  return env->NewStringUTF(js.str().c_str());
 }catch(const std::exception& e){jclass cls=env->FindClass("java/lang/IllegalStateException");if(cls)env->ThrowNew(cls,e.what());return nullptr;}
}
