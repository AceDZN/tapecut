#include "encoder.h"
#include <jni.h>

namespace {
struct Progress {
    JNIEnv* env;
    jobject listener;
    jmethodID method;
};

int report(void* context, int64_t done, int64_t total) {
    auto* p = static_cast<Progress*>(context);
    p->env->CallVoidMethod(p->listener, p->method, double(done) / double(total));
    return !p->env->ExceptionCheck();
}
}

extern "C" JNIEXPORT jint JNICALL
Java_com_tapecut_encoding_Mp3Encoder_encodeFile(JNIEnv* env, jobject, jint input, jint output,
                                                 jint kbps, jobject listener) {
    jclass type = env->GetObjectClass(listener);
    jmethodID method = env->GetMethodID(type, "onProgress", "(D)V");
    if (!method) return -1;
    Progress p{env, listener, method};
    return tapecut_encode_mp3(input, output, kbps, report, &p);
}
