25AI - PROYEK ANDROID (PROTOTIPE UI)
===================================

Isi proyek:
- Aplikasi Android WebView dengan nama 25AI
- Identitas logo 25AI
- Halaman Home, Text to Video, Image to Video, Long Video Studio, Assets, Profile
- Rancangan alur video panjang sampai target 60 menit melalui penggabungan klip

PENTING:
Ini adalah prototipe antarmuka Android. Tombol Generate masih mode demo dan BELUM menghasilkan video AI.
Agar benar-benar menghasilkan video diperlukan:
1. Backend/API server (misalnya FastAPI)
2. API penyedia model video AI atau model open-source yang di-host sendiri
3. Sistem antrean pekerjaan, penyimpanan cloud, dan pemrosesan FFmpeg
4. Autentikasi, pembatasan penggunaan/kredit, serta keamanan API key
Jangan menaruh API key rahasia di dalam APK.

CARA MEMBUAT APK:
1. Salin folder proyek ini ke komputer yang memiliki Android Studio.
2. Buka Android Studio > Open > pilih folder 25ai-android.
3. Tunggu Gradle Sync dan unduh Android SDK Platform 35 jika diminta.
4. Pilih Build > Build Bundle(s) / APK(s) > Build APK(s).
5. APK debug biasanya tersedia di app/build/outputs/apk/debug/app-debug.apk.

Persyaratan build: Android Studio modern, JDK 17, Android SDK Platform 35, Android Gradle Plugin 8.7.3.
Minimum Android yang ditargetkan: Android 6.0 (API 23).

Paket aplikasi: com.twentyfiveai.studio
Versi: 1.0.0
