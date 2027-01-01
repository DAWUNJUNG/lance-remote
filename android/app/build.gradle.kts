import java.util.Properties

plugins {
    id("com.android.application")
}

// The release key lives outside the repository. Values come from the environment (CI) or from
// android/signing.properties (untracked); without them release builds are signed with the debug key.
val signing = Properties().apply {
    val file = rootProject.file("signing.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
fun secret(name: String): String? = providers.environmentVariable(name).orNull ?: signing.getProperty(name)
val keystorePath = secret("TAILREMOTE_KEYSTORE")
val keystorePassword = secret("TAILREMOTE_KEYSTORE_PASSWORD")
    ?: secret("TAILREMOTE_KEYSTORE_PASSWORD_FILE")?.let { File(it).readText().trim() }

// Set by the release workflow; other builds sort below the first fork release (docs/DEVELOPMENT.md).
val appVersion = providers.gradleProperty("appVersion").getOrElse("2.5.100")
val versionParts = appVersion.split('.').map { it.toInt() }
require(versionParts.size == 3 && versionParts.all { it in 0..999 }) { "appVersion must be MAJOR.MINOR.PATCH" }

android {
    namespace = "com.dawunjung.tailremote.android"
    compileSdk = 37
    buildToolsVersion = "36.0.0"
    ndkVersion = "29.0.14206865"

    defaultConfig {
        applicationId = "com.dawunjung.tailremote.android"
        minSdk = 28
        // 37 adds the local-network runtime permission; see README.
        targetSdk = 36
        versionCode = versionParts[0] * 1_000_000 + versionParts[1] * 1_000 + versionParts[2]
        versionName = appVersion
        // The repository's first name, see shared/update_trust.h.
        buildConfigField("String", "RELEASES", "\"https://github.com/DAWUNJUNG/lance-version/releases\"")
        buildConfigField("String", "UPDATE_KEY", "\"fRN5QJKO9UKBT0Q3J4rcqFbVE7h3aYNYtYhpv+EQLGA=\"")
        buildConfigField("String", "PHONE_DOOR", "\"\"")
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // tailrtc and its JNI layer, for a phone that is controlled.
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.31.6"
        }
    }

    signingConfigs {
        if (keystorePath != null && keystorePassword != null) {
            create("release") {
                storeFile = File(keystorePath)
                storePassword = keystorePassword
                keyAlias = "tailremote"
                keyPassword = keystorePassword
            }
        }
    }

    // Two kinds of the same app: each replaces the other, and each updates to its own kind. Google Play Protect blocks
    // apps from a browser that contain an accessibility service, and only controlling this phone needs one.
    flavorDimensions += "kind"
    productFlavors {
        create("view") {
            dimension = "kind"
            buildConfigField("boolean", "PHONE_HOST", "false")
            buildConfigField("String", "UPDATE_ENTRY", "\"android-view\"")
        }
        create("control") {
            dimension = "kind"
            buildConfigField("boolean", "PHONE_HOST", "true")
            buildConfigField("String", "UPDATE_ENTRY", "\"android\"") // its name before there were two
        }
    }

    buildTypes {
        debug {
            // Rehearse an update from a server of your own: -PtestReleases=https://localhost:8443 -PtestUpdateKey=…
            providers.gradleProperty("testReleases").orNull?.let { buildConfigField("String", "RELEASES", "\"$it\"") }
            providers.gradleProperty("testUpdateKey").orNull?.let { buildConfigField("String", "UPDATE_KEY", "\"$it\"") }

            // A phone without Tailscale, such as an emulator, can be controlled at this address: -PtestHost=10.0.2.15
            // Never in a release, whatever is passed; tests/check-release-door.sh looks.
            providers.gradleProperty("testHost").orNull?.let { buildConfigField("String", "PHONE_DOOR", "\"$it\"") }
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
        resValues = false
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    androidResources {
        // The libraries name Chinese by country.
        localeFilters += listOf("en", "ko", "ja", "b+zh+Hans", "b+zh+Hant", "zh-rCN", "zh-rTW", "zh-rHK")
    }
    lint {
        abortOnError = true
        warningsAsErrors = false
        disable += listOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }
    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1,versions/9/OSGI-INF/MANIFEST.MF}"
    }
}

/** Copies the shared viewer into assets/web, and the licences the settings show. */
abstract class BundleWeb : DefaultTask() {
    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val source: DirectoryProperty

    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val notices: RegularFileProperty

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    @TaskAction
    fun run() {
        val target = output.get().asFile
        target.deleteRecursively()
        source.get().asFile.copyRecursively(File(target, "web"))
        notices.get().asFile.copyTo(File(target, "licenses.txt"))
    }
}

/**
 * A throwaway certificate for https://localhost, made on this machine for each clean build. Only debug
 * builds trust it (src/debug/res/xml/network_security_config.xml); release builds never see it.
 */
abstract class TestCertificate : DefaultTask() {
    @get:OutputDirectory
    abstract val resources: DirectoryProperty

    @get:OutputDirectory
    abstract val assets: DirectoryProperty

    @get:Inject
    abstract val exec: ExecOperations

    @TaskAction
    fun run() {
        val raw = resources.dir("raw").get().asFile.apply { deleteRecursively(); mkdirs() }
        val store = File(assets.get().asFile.apply { deleteRecursively(); mkdirs() }, "fake-host.p12")
        val keytool = File(System.getProperty("java.home"), "bin/keytool").path
        val common = listOf("-storetype", "PKCS12", "-keystore", store.path, "-storepass", "fake-host", "-alias", "fake-host")
        exec.exec {
            commandLine(listOf(keytool, "-genkeypair", "-keyalg", "RSA", "-keysize", "2048", "-validity", "365",
                "-dname", "CN=Lance Remote test host", "-ext", "SAN=dns:localhost,ip:127.0.0.1", "-ext", "BC=ca:true") + common)
        }
        exec.exec {
            commandLine(listOf(keytool, "-exportcert", "-rfc", "-file", File(raw, "fake_host.pem").path) + common)
        }
    }
}

val bundleWeb = tasks.register<BundleWeb>("bundleWeb") {
    source = rootProject.layout.projectDirectory.dir("../web")
    notices = rootProject.layout.projectDirectory.file("THIRD_PARTY_NOTICES.md")
}
val testCertificate = tasks.register<TestCertificate>("testCertificate")

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(bundleWeb, BundleWeb::output)
        if (variant.buildType == "debug") {
            variant.sources.res?.addGeneratedSourceDirectory(testCertificate, TestCertificate::resources)
            variant.androidTest?.sources?.assets?.addGeneratedSourceDirectory(testCertificate, TestCertificate::assets)
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.appcompat:appcompat:1.8.0")
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("com.google.android.material:material:1.14.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0") { isTransitive = false }
    implementation("com.google.zxing:core:3.6.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")

    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test:core-ktx:1.7.0")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.4.1")
    androidTestImplementation("com.squareup.okhttp3:mockwebserver3:5.5.1")
    // A real WebRTC peer, so the fake host receives exactly what a computer would.
    androidTestImplementation("io.getstream:stream-webrtc-android:1.3.10")
}
