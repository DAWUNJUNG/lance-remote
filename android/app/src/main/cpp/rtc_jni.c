/* The thin layer between Rtc.kt and tailrtc. One handle is one viewer. */
#include <jni.h>
#include <stdlib.h>
#include <string.h>

#include "tailrtc.h"

#define MAX_ADDRESSES 4
#define ANSWER_SIZE 16384

typedef struct {
    tailrtc_t *rtc;
    jobject owner;
} peer_t;

static JavaVM *g_vm;
static jmethodID g_on_event, g_on_message;
enum { EVENT_CONNECTED, EVENT_DISCONNECTED, EVENT_SILENT, EVENT_KEYFRAME, EVENT_BITRATE, EVENT_OPEN };

/* Callbacks come on the engine's own thread, which ends with the engine: attach for one call only. */
static JNIEnv *enter(int *attached) {
    JNIEnv *env = NULL;
    *attached = 0;
    if ((*g_vm)->GetEnv(g_vm, (void **)&env, JNI_VERSION_1_6) == JNI_OK) return env;
    if ((*g_vm)->AttachCurrentThread(g_vm, &env, NULL) != JNI_OK) return NULL;
    *attached = 1;
    return env;
}

static void leave(JNIEnv *env, int attached) {
    if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
    if (attached) (*g_vm)->DetachCurrentThread(g_vm);
}

static void event(void *user, int what, jlong value) {
    peer_t *peer = user;
    int attached;
    JNIEnv *env = enter(&attached);
    if (!env) return;
    (*env)->CallVoidMethod(env, peer->owner, g_on_event, (jint)what, value);
    leave(env, attached);
}

static void on_connected(void *user) { event(user, EVENT_CONNECTED, 0); }
static void on_disconnected(void *user) { event(user, EVENT_DISCONNECTED, 0); }
static void on_silent(void *user) { event(user, EVENT_SILENT, 0); }
static void on_keyframe(void *user) { event(user, EVENT_KEYFRAME, 0); }
static void on_bitrate(void *user, uint32_t bps) { event(user, EVENT_BITRATE, (jlong)bps); }
static void on_open(void *user, const char *label) {
    if (strcmp(label, "input") == 0) event(user, EVENT_OPEN, 0);
}

static void on_message(void *user, const uint8_t *data, size_t len) {
    peer_t *peer = user;
    int attached;
    JNIEnv *env = enter(&attached);
    if (!env) return;
    jbyteArray bytes = (*env)->NewByteArray(env, (jsize)len);
    if (bytes) {
        (*env)->SetByteArrayRegion(env, bytes, 0, (jsize)len, (const jbyte *)data);
        (*env)->CallVoidMethod(env, peer->owner, g_on_message, bytes);
        if (!attached) (*env)->DeleteLocalRef(env, bytes);
    }
    leave(env, attached);
}

static jlong JNICALL create(JNIEnv *env, jobject self, jint max_bps, jboolean tailscale_only) {
    peer_t *peer = calloc(1, sizeof(*peer));
    if (!peer) return 0;
    peer->owner = (*env)->NewGlobalRef(env, self);
    tailrtc_config_t config = {
        .user_data = peer,
        .on_connected = on_connected,
        .on_disconnected = on_disconnected,
        .on_silent = on_silent,
        .on_request_keyframe = on_keyframe,
        .on_target_bitrate = on_bitrate,
        .on_datachannel_open = on_open,
        .on_datachannel_message = on_message,
        .max_bitrate_bps = (uint32_t)max_bps,
        .min_bitrate_bps = 300000u,
        .mtu = 1200,
        .tailscale_only = tailscale_only ? 1 : 0,
    };
    peer->rtc = tailrtc_create(&config);
    if (!peer->rtc) {
        (*env)->DeleteGlobalRef(env, peer->owner);
        free(peer);
        return 0;
    }
    return (jlong)(intptr_t)peer;
}

static jstring JNICALL offer(JNIEnv *env, jobject self, jlong handle, jstring sdp, jobjectArray addresses) {
    (void)self;
    peer_t *peer = (peer_t *)(intptr_t)handle;
    jstring kept[MAX_ADDRESSES];
    const char *ips[MAX_ADDRESSES];
    size_t count = 0;
    jsize given = (*env)->GetArrayLength(env, addresses);
    for (jsize i = 0; i < given && count < MAX_ADDRESSES; ++i) {
        kept[count] = (*env)->GetObjectArrayElement(env, addresses, i);
        ips[count] = (*env)->GetStringUTFChars(env, kept[count], NULL);
        if (ips[count]) ++count;
    }
    const char *text = (*env)->GetStringUTFChars(env, sdp, NULL);
    char *answer = calloc(1, ANSWER_SIZE);
    jstring result = NULL;
    if (text && answer && tailrtc_handle_offer(peer->rtc, text, ips, count, answer, ANSWER_SIZE) == 0)
        result = (*env)->NewStringUTF(env, answer);
    free(answer);
    if (text) (*env)->ReleaseStringUTFChars(env, sdp, text);
    for (size_t i = 0; i < count; ++i) (*env)->ReleaseStringUTFChars(env, kept[i], ips[i]);
    return result;
}

/* One encoded picture (Annex B) from MediaCodec's direct buffer. */
static jboolean JNICALL video(JNIEnv *env, jobject self, jlong handle, jobject buffer, jint offset, jint size, jlong pts_us, jboolean key) {
    (void)self;
    peer_t *peer = (peer_t *)(intptr_t)handle;
    uint8_t *base = (*env)->GetDirectBufferAddress(env, buffer);
    jlong capacity = (*env)->GetDirectBufferCapacity(env, buffer);
    if (!base || offset < 0 || size <= 0 || (jlong)offset + size > capacity) return JNI_FALSE;
    tailrtc_video_frame_t frame = {
        .codec = TAILRTC_CODEC_H264,
        .data = base + offset,
        .len = (size_t)size,
        .rtp_timestamp_90khz = (uint32_t)((uint64_t)pts_us * 90u / 1000u),
        .is_keyframe = key ? 1 : 0,
    };
    return tailrtc_send_video_frame_ex(peer->rtc, &frame) >= 0;
}

static jboolean JNICALL send(JNIEnv *env, jobject self, jlong handle, jbyteArray data, jboolean binary) {
    (void)self;
    peer_t *peer = (peer_t *)(intptr_t)handle;
    jsize len = (*env)->GetArrayLength(env, data);
    jbyte *bytes = (*env)->GetByteArrayElements(env, data, NULL);
    if (!bytes) return JNI_FALSE;
    int rc = binary ? tailrtc_send_datachannel_binary(peer->rtc, (const uint8_t *)bytes, (size_t)len)
                    : tailrtc_send_datachannel(peer->rtc, (const char *)bytes, (size_t)len);
    (*env)->ReleaseByteArrayElements(env, data, bytes, JNI_ABORT);
    return rc == 0;
}

static void JNICALL clock_start(JNIEnv *env, jobject self, jlong handle, jlong ns) {
    (void)env; (void)self;
    tailrtc_set_media_clock(((peer_t *)(intptr_t)handle)->rtc, (uint64_t)ns);
}

/* Waits for the engine's thread, so never call it from a callback. */
static void JNICALL destroy(JNIEnv *env, jobject self, jlong handle) {
    (void)self;
    peer_t *peer = (peer_t *)(intptr_t)handle;
    tailrtc_destroy(peer->rtc);
    (*env)->DeleteGlobalRef(env, peer->owner);
    free(peer);
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *reserved) {
    (void)reserved;
    g_vm = vm;
    JNIEnv *env;
    if ((*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) return JNI_ERR;
    jclass type = (*env)->FindClass(env, "com/dawunjung/tailremote/android/Rtc");
    if (!type) return JNI_ERR;
    static const JNINativeMethod methods[] = {
        {"create", "(IZ)J", (void *)create},
        {"offer", "(JLjava/lang/String;[Ljava/lang/String;)Ljava/lang/String;", (void *)offer},
        {"video", "(JLjava/nio/ByteBuffer;IIJZ)Z", (void *)video},
        {"send", "(J[BZ)Z", (void *)send},
        {"clock", "(JJ)V", (void *)clock_start},
        {"destroy", "(J)V", (void *)destroy},
    };
    g_on_event = (*env)->GetMethodID(env, type, "onEvent", "(IJ)V");
    g_on_message = (*env)->GetMethodID(env, type, "onMessage", "([B)V");
    if (!g_on_event || !g_on_message ||
        (*env)->RegisterNatives(env, type, methods, sizeof(methods) / sizeof(methods[0])) != 0) return JNI_ERR;
    return JNI_VERSION_1_6;
}
