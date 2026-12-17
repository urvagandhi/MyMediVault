# =====================================================================
# MyMediVault — ProGuard / R8 rules
# =====================================================================
# Rule of thumb: keep our own application packages fully, then add
# targeted rules for each third-party library that uses reflection.
# =====================================================================

# ---------------------------------------------------------------------------
# 1.  KEEP ATTRIBUTES  (must come before any -keep rules)
# ---------------------------------------------------------------------------
-keepattributes Signature
-keepattributes *Annotation*
-keepattributes Exceptions
-keepattributes InnerClasses
-keepattributes EnclosingMethod
-keepattributes SourceFile,LineNumberTable   # keeps stack-traces readable in release

# ---------------------------------------------------------------------------
# 2.  OUR OWN APPLICATION CODE
#     Keep only Gson models and Retrofit API interfaces; let R8 obfuscate
#     UI, ViewModels, repositories, workers, and utilities.
# ---------------------------------------------------------------------------

# Gson-serialised model classes
-keep class com.hospital.management.data.models.** { *; }

# ---------------------------------------------------------------------------
# 3.  GSON
#     Classes with @SerializedName survive obfuscation automatically because
#     Gson reads the annotation value (not the field name).  Still, keep the
#     whole Gson library and annotate that fields bearing @SerializedName must
#     not be removed.
# ---------------------------------------------------------------------------
-keep class com.google.gson.** { *; }
-keep class com.google.gson.internal.** { *; }
-dontwarn com.google.gson.**

-keepclassmembers class * {
    @com.google.gson.annotations.SerializedName <fields>;
}
-keepclassmembers class * {
    @com.google.gson.annotations.Expose <fields>;
}

# CRITICAL: Preserve TypeToken generic type info for R8 3.0+ compatibility.
# Without these rules, Retrofit suspend functions throw at runtime:
#   "java.lang.Class cannot be cast to java.lang.reflect.ParameterizedType"
# This affects ALL Retrofit suspend calls — login, register, forgot-password, etc.
-keep,allowobfuscation,allowshrinking class com.google.gson.reflect.TypeToken
-keep,allowobfuscation,allowshrinking class * extends com.google.gson.reflect.TypeToken

# Keep all ParameterizedType implementations so Gson's type resolution works
-keep public class * implements java.lang.reflect.Type { *; }
-keep public class * implements java.lang.reflect.ParameterizedType { *; }

# ---------------------------------------------------------------------------
# 4.  RETROFIT 2
# ---------------------------------------------------------------------------
-keep class retrofit2.** { *; }
-keep interface retrofit2.** { *; }
-dontwarn retrofit2.**

# Keep every method annotated with a Retrofit HTTP verb on every interface
-keepclassmembers,allowshrinking,allowobfuscation interface * {
    @retrofit2.http.* <methods>;
}

# ApiService is accessed via ApiService::class.java (class literal); keep it fully
-keep interface com.hospital.management.data.api.ApiService { *; }

# ---------------------------------------------------------------------------
# 5.  OKHTTP 3
# ---------------------------------------------------------------------------
-keep class okhttp3.** { *; }
-keep interface okhttp3.** { *; }
-keep class okhttp3.internal.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**

# ---------------------------------------------------------------------------
# 6.  KOTLIN COROUTINES
# ---------------------------------------------------------------------------
-keep class kotlinx.coroutines.** { *; }
-dontwarn kotlinx.coroutines.**

# Required for coroutine state-machine continuations
-keepclassmembers class kotlinx.coroutines.** {
    volatile <fields>;
}
-keepclassmembernames class kotlinx.coroutines.** {
    volatile <fields>;
}

# ---------------------------------------------------------------------------
# 7.  ANDROIDX SECURITY (EncryptedSharedPreferences / MasterKey)
# ---------------------------------------------------------------------------
-keep class androidx.security.crypto.** { *; }
-dontwarn androidx.security.crypto.**

# ---------------------------------------------------------------------------
# 8.  ANDROIDX BIOMETRIC
# ---------------------------------------------------------------------------
-keep class androidx.biometric.** { *; }
-dontwarn androidx.biometric.**

# ---------------------------------------------------------------------------
# 9.  ROOM DATABASE
# ---------------------------------------------------------------------------
-keep class androidx.room.** { *; }
-dontwarn androidx.room.**

# Room generates implementations at compile time; keep generated classes
-keep class * extends androidx.room.RoomDatabase { *; }
-keep @androidx.room.Entity class * { *; }
-keep @androidx.room.Dao interface * { *; }

# ---------------------------------------------------------------------------
# 10.  FIREBASE / GOOGLE SERVICES
# ---------------------------------------------------------------------------
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# ---------------------------------------------------------------------------
# 11.  (removed — iText7 dep dropped in TD-A06)
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# 12.  GLIDE  (image loading)
# ---------------------------------------------------------------------------
-keep class com.bumptech.glide.** { *; }
-dontwarn com.bumptech.glide.**

# Glide generated API (if using AppGlideModule)
-keep public class * implements com.bumptech.glide.module.GlideModule
-keep class * extends com.bumptech.glide.module.AppGlideModule { *; }
-keep public enum com.bumptech.glide.load.ImageHeaderParser$** {
    **[] $VALUES;
    public *;
}

# ---------------------------------------------------------------------------
# 13.  VIEWBINDING
# ---------------------------------------------------------------------------
-keepclassmembers class * implements androidx.viewbinding.ViewBinding {
    public static * inflate(android.view.LayoutInflater);
    public static * inflate(android.view.LayoutInflater, android.view.ViewGroup, boolean);
    public static * bind(android.view.View);
}

# (Compose rules removed — dep dropped in TD-A06)

# ---------------------------------------------------------------------------
# 14.  WORKMANAGER
# ---------------------------------------------------------------------------
-keep class androidx.work.** { *; }
-dontwarn androidx.work.**
-keep class * extends androidx.work.Worker { *; }
-keep class * extends androidx.work.CoroutineWorker { *; }

# ---------------------------------------------------------------------------
# 15.  (removed — Shimmer dep dropped in TD-A06)
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# 16.  MISC dontwarn suppressions (build noise from transitive deps)
# ---------------------------------------------------------------------------
-dontwarn javax.annotation.**
-dontwarn kotlin.reflect.jvm.internal.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**
-dontwarn org.jspecify.**

# ---------------------------------------------------------------------------
# 17.  GAPS identified during release-build login debugging (2026-04-21)
# ---------------------------------------------------------------------------

# Let R8 obfuscate domain classes (data.models.** is kept for Gson)

# GAP 2: Kotlin metadata + coroutine continuations (required for Gson reflection +
#        suspend-function generic resolution). Missing metadata makes Kotlin data
#        classes look like Java POJOs with no constructors to Gson.
-keep class kotlin.Metadata { *; }
-keepattributes RuntimeVisibleAnnotations, RuntimeVisibleParameterAnnotations
-keepattributes AnnotationDefault
-keep class kotlin.coroutines.Continuation
-keepclassmembers class kotlin.coroutines.jvm.internal.** { *; }

# GAP 3: Stronger Gson rules — keep no-arg constructor synthesis + enum reflection
-keepclassmembers,allowobfuscation class * {
    @com.google.gson.annotations.SerializedName <fields>;
}
-keepclassmembers class com.hospital.management.data.models.** {
    <init>(...);
    <fields>;
}
-keepclassmembers enum com.hospital.management.** { *; }

# GAP 4: OkHttp / Okio — explicit keeps on top of the -dontwarn above
-keep class okhttp3.** { *; }
-keep interface okhttp3.** { *; }

# Retrofit suspend function reflection — belt-and-braces on top of section 4
-keep,allowobfuscation,allowshrinking interface retrofit2.Call
-keep,allowobfuscation,allowshrinking class retrofit2.Response
