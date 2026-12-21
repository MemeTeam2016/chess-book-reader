plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The web app (../../web) is copied into the APK's assets as www/.
val webDir = rootProject.file("../web")
val webAssets = layout.buildDirectory.dir("generated/webassets")
val syncWeb by tasks.registering(Sync::class) {
    from(webDir)
    into(webAssets.map { it.dir("www") })
}

android {
    namespace = "com.memeteam.chessbooks"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.memeteam.chessbooks"
        minSdk = 31
        targetSdk = 34
        versionCode = 12
        versionName = "1.0.10"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    sourceSets["main"].assets.srcDir(webAssets)
    androidResources {
        // keep the big runtime files stored, not compressed, so they stream quickly
        noCompress += listOf("wasm", "zip", "whl", "data", "bcmap", "pfb", "ttf")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

tasks.named("preBuild") { dependsOn(syncWeb) }

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
