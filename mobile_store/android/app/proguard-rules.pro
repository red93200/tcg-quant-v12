# TCG Quant V12.5 — Durcissement R8 / ProGuard Release & Protection Propriété Intellectuelle
-repackageclasses 'o'
-allowaccessmodification
-renamesourcefileattribute SourceFile
-keepattributes Exceptions,InnerClasses,Signature,Deprecated,*Annotation*

# Conserver les bridges JavaScript -> Android Natif
-keepclassmembers class app.tcgquant.classeur.MainActivity$TCGAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class app.tcgquant.classeur.MainActivity$PlayBillingBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.android.billingclient.** { *; }
-dontwarn com.google.android.gms.**
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Annotations JSR-305 compile-time uniquement (dépendance Tink / SQLCipher)
-dontwarn javax.annotation.Nullable
-dontwarn javax.annotation.concurrent.GuardedBy

# Supprimer les logs debug/verbose en build Release Play Store
-assumenosideeffects class android.util.Log {
    public static boolean isLoggable(java.lang.String, int);
    public static int v(...);
    public static int d(...);
    public static int i(...);
}

# TCG Quant - scanner natif CameraX et ponts JS
-keep class app.tcgquant.classeur.NativeCardScannerActivity { *; }
-keepclassmembers class app.tcgquant.classeur.MainActivity$TCGAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class app.tcgquant.classeur.MainActivity$PlayBillingBridge {
    @android.webkit.JavascriptInterface <methods>;
}

-keep class app.tcgquant.classeur.CardOcrEngine { *; }
