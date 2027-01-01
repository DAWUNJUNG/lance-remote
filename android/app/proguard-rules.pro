# Views named in layouts are kept by the default rules; nothing here is reached by reflection.
# rtc_jni.c finds these by name; nothing in Kotlin calls them, so they would be dropped.
-keep class com.dawunjung.tailremote.android.Rtc {
    void onEvent(int, long);
    void onMessage(byte[]);
    native <methods>;
}
