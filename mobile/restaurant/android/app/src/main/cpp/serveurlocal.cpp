// Lance Node.js (nodejs-mobile) dans le processus du serveur local (ServeurLocalService, processus « :serveur »).
// La sortie de Node (console.log, erreurs) part dans logcat (étiquette « ZedekaServeur ») et dans le journal du
// serveur, écrit par box.mjs lui-même. Un seul Node par processus : pour le relancer, le service arrête son processus.
#include <jni.h>
#include <android/log.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include "node.h"

static int pipeFd[2];

static void* logThread(void*) {
  char buf[1024];
  ssize_t n;
  while ((n = read(pipeFd[0], buf, sizeof buf - 1)) > 0) {
    if (buf[n - 1] == '\n') n--;
    buf[n] = 0;
    __android_log_write(ANDROID_LOG_INFO, "ZedekaServeur", buf);
  }
  return nullptr;
}

static void redirectOutput() {
  setvbuf(stdout, nullptr, _IOLBF, 0);
  setvbuf(stderr, nullptr, _IONBF, 0);
  if (pipe(pipeFd) != 0) return;
  dup2(pipeFd[1], STDOUT_FILENO);
  dup2(pipeFd[1], STDERR_FILENO);
  pthread_t t;
  if (pthread_create(&t, nullptr, logThread, nullptr) == 0) pthread_detach(t);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_zedeka_restaurant_ServeurLocalService_startNode(JNIEnv* env, jobject, jobjectArray args, jobjectArray vars) {
  // Variables d'environnement du serveur (dossier des données, port, migrations, site).
  jsize nv = env->GetArrayLength(vars);
  for (jsize i = 0; i + 1 < nv; i += 2) {
    auto k = (jstring)env->GetObjectArrayElement(vars, i);
    auto v = (jstring)env->GetObjectArrayElement(vars, i + 1);
    const char* ks = env->GetStringUTFChars(k, nullptr);
    const char* vs = env->GetStringUTFChars(v, nullptr);
    setenv(ks, vs, 1);
    env->ReleaseStringUTFChars(k, ks);
    env->ReleaseStringUTFChars(v, vs);
  }
  // node::Start attend des arguments dans un seul bloc de mémoire contigu.
  jsize argc = env->GetArrayLength(args);
  std::vector<std::string> list;
  size_t size = 0;
  for (jsize i = 0; i < argc; i++) {
    auto s = (jstring)env->GetObjectArrayElement(args, i);
    const char* c = env->GetStringUTFChars(s, nullptr);
    list.emplace_back(c);
    size += strlen(c) + 1;
    env->ReleaseStringUTFChars(s, c);
  }
  char* block = (char*)calloc(size, 1);
  std::vector<char*> argv;
  char* p = block;
  for (auto& s : list) {
    memcpy(p, s.c_str(), s.size());
    argv.push_back(p);
    p += s.size() + 1;
  }
  redirectOutput();
  return node::Start((int)argv.size(), argv.data());
}
