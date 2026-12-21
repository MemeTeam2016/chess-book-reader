package com.memeteam.chessbooks

import android.annotation.SuppressLint
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.IOException

/**
 * Hosts the web app (assets/www) in a WebView served from
 * https://appassets.androidplatform.net/ so it runs as a secure origin
 * (needed for WebAssembly workers: Stockfish, Pyodide, pdf.js).
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: ScanWebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    @Volatile private var intentPdf: Uri? = null
    @Volatile private var intentSerial = 0

    private val pickPdf = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        fileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        fileCallback = null
    }

    private lateinit var library: Library
    private val saveBackup = registerForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
        if (uri != null) { tellPage("saving"); library.backup(uri) }
    }
    private val pickBackup = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) { tellPage("opening"); library.openBackup(uri) }
    }

    private val onLibraryEvent: () -> Unit = {
        runOnUiThread { web.evaluateJavascript("window.onLibraryEvent && window.onLibraryEvent()", null) }
    }

    private fun tellPage(state: String) =
        web.evaluateJavascript("window.onLibraryBusy && window.onLibraryBusy('$state')", null)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // never let the screen sleep while the app is open
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        if (BuildConfigHelper.isDebuggable(this)) WebView.setWebContentsDebuggingEnabled(true)

        library = Library.get(this)
        library.onEvent = onLibraryEvent

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/intent/") { intentPdfResponse() }
            .addPathHandler("/library/") { path -> libraryResponse("library", path) }
            .addPathHandler("/restore/") { path -> libraryResponse("restore", path) }
            .addPathHandler("/") { path -> assetResponse(path) }
            .build()

        web = ScanWebView(this)
        setContentView(web)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = true
            builtInZoomControls = false
            setSupportZoom(false)
            textZoom = 100
        }
        web.addJavascriptInterface(Bridge(), "AndroidApp")
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.scheme == "https" && request.url.host == HOST) return false
                openExternal(request.url)   // Lichess and other web links go to the browser / Lichess app
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // the page ran out of memory or crashed: start over rather than close the app
                recreate()
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    pickPdf.launch(arrayOf("application/pdf"))
                    true
                } catch (e: ActivityNotFoundException) {
                    fileCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.onAndroidBack ? window.onAndroidBack() : false") { r ->
                    if (r != "true") finish()
                }
            }
        })

        takeIntent(intent)
        web.loadUrl("https://$HOST/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (takeIntent(intent)) web.evaluateJavascript("window.onAndroidIntent && window.onAndroidIntent()", null)
    }

    // Pausing the WebView lets the page see it is hidden (it saves the reading position
    // then). Not while a book is being read: see ScanWebView.
    private var scanning = false
    private var webPaused = false

    override fun onPause() {
        super.onPause()
        if (!scanning) { web.onPause(); webPaused = true }
    }

    override fun onResume() {
        super.onResume()
        if (webPaused) { web.onResume(); webPaused = false }
    }

    override fun onDestroy() {
        ScanService.stop(this)   // the page doing the scan is going away
        if (library.onEvent === onLibraryEvent) library.onEvent = null
        super.onDestroy()
    }

    private var askedNotify = false

    private fun setScanning(on: Boolean, title: String, percent: Int) {
        scanning = on
        web.keepRunning = on
        if (on) {
            // the renderer would otherwise lose its priority once the app is off screen
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            ScanService.update(this, title, percent)
            // the progress notification needs permission on Android 13+; the scan goes on without it
            if (!askedNotify && Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                askedNotify = true
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
            }
        } else {
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
            ScanService.stop(this)
        }
    }

    private fun takeIntent(intent: Intent?): Boolean {
        val uri: Uri? = when (intent?.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> if (Build.VERSION.SDK_INT >= 33)
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_STREAM)
            else -> null
        }
        // only content:// from other apps: a file:// URI could point this app at its own private files
        if (uri == null || uri.scheme != "content") return false
        intentPdf = uri
        intentSerial++
        return true
    }

    // Links leave the app only as ordinary web/mail links; anything else (file:, content:,
    // intent:, javascript:...) coming from a PDF's link annotations is dropped.
    private fun openExternal(uri: Uri) {
        if (uri.scheme?.lowercase() !in setOf("https", "http", "mailto")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {   // no app for it, or the system refused: ignore rather than crash
        }
    }

    private fun launchPicker(f: () -> Unit) = try { f() } catch (_: ActivityNotFoundException) {}

    private fun displayName(uri: Uri): String {
        try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0)?.let { return it }
            }
        } catch (_: Exception) {
        }
        return uri.lastPathSegment?.substringAfterLast('/') ?: "book.pdf"
    }

    private fun intentPdfResponse(): WebResourceResponse? {
        val uri = intentPdf ?: return null
        return try {
            val stream = contentResolver.openInputStream(uri) ?: return null
            WebResourceResponse("application/pdf", null, stream)
        } catch (e: Exception) {
            null
        }
    }

    private fun libraryResponse(area: String, name: String): WebResourceResponse {
        val stream = library.open(area, name)
            ?: return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)
        val pdf = name.endsWith(".pdf")
        return WebResourceResponse(if (pdf) "application/pdf" else "application/json", if (pdf) null else "utf-8", stream).apply {
            responseHeaders = mapOf("Cache-Control" to "no-store")
        }
    }

    private fun assetResponse(path: String): WebResourceResponse? {
        val p = path.ifEmpty { "index.html" }
        if (p.contains("..")) return null
        return try {
            val stream = assets.open("www/$p")
            WebResourceResponse(mimeOf(p), if (isText(p)) "utf-8" else null, stream).apply {
                responseHeaders = mapOf("Cache-Control" to "no-cache")
            }
        } catch (e: IOException) {
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)
        }
    }

    private fun isText(p: String) = p.substringAfterLast('.') in setOf("html", "js", "mjs", "css", "json", "py", "svg")

    private fun mimeOf(p: String): String = when (p.substringAfterLast('.').lowercase()) {
        "html" -> "text/html"
        "js", "mjs" -> "text/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "wasm" -> "application/wasm"
        "svg" -> "image/svg+xml"
        "py" -> "text/plain"
        "zip", "whl" -> "application/zip"
        "ttf" -> "font/ttf"
        else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(p.substringAfterLast('.'))
            ?: "application/octet-stream"
    }

    inner class Bridge {
        @JavascriptInterface
        fun openUrl(url: String) {
            val uri = Uri.parse(url)
            runOnUiThread { openExternal(uri) }   // openExternal checks the scheme
        }

        /** full screen (landscape reading): hide the status and navigation bars; a swipe in from an edge shows them for a moment */
        @JavascriptInterface
        fun setFullscreen(on: Boolean) {
            runOnUiThread {
                val c = WindowCompat.getInsetsController(window, window.decorView)
                if (on) {
                    c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    c.hide(WindowInsetsCompat.Type.systemBars())
                } else {
                    c.show(WindowInsetsCompat.Type.systemBars())
                }
            }
        }

        /** a book's diagrams are being read ([percent] -1: starting), or reading has finished (on = false) */
        @JavascriptInterface
        fun scanning(on: Boolean, title: String, percent: Int) {
            val t = title.take(200)
            val p = percent.coerceIn(-1, 100)
            runOnUiThread { setScanning(on, t, p) }
        }

        // the library's files: see Library
        @JavascriptInterface fun libraryList(): String = library.list()
        @JavascriptInterface fun librarySave(name: String, json: String) = library.save(name, json)
        @JavascriptInterface fun libraryFlush(): String = library.flush()
        @JavascriptInterface fun libraryDelete(id: String) = library.delete(id)
        @JavascriptInterface fun pdfBegin(id: String): String = library.pdfBegin(id)
        @JavascriptInterface fun pdfChunk(id: String, b64: String): String = library.pdfChunk(id, b64)
        @JavascriptInterface fun pdfEnd(id: String): String = library.pdfEnd(id)
        @JavascriptInterface fun libraryEvent(): String? = library.takeEvent()
        @JavascriptInterface fun adoptPdf(id: String): Boolean = library.adoptPdf(id)
        @JavascriptInterface fun restoreDone() = library.restoreDone()

        /** ask where to save a backup of the whole library, then save it */
        @JavascriptInterface
        fun backup() = runOnUiThread { launchPicker { saveBackup.launch("Chess Books backup ${java.time.LocalDate.now()}.zip") } }

        /** ask for a backup file and open it */
        @JavascriptInterface
        fun restore() = runOnUiThread { launchPicker { pickBackup.launch(arrayOf("*/*")) } }

        @JavascriptInterface
        fun hasIntentPdf(): Boolean = intentPdf != null

        /** {"url": ..., "name": ...} for the PDF another app asked us to open, once; else null */
        @JavascriptInterface
        fun takeIntentPdf(): String? {
            val uri = intentPdf ?: return null
            val name = displayName(uri)
            return JSONObject().put("url", "https://$HOST/intent/$intentSerial.pdf").put("name", name).toString()
        }

        /** the page has read the PDF into its library */
        @JavascriptInterface
        fun doneIntentPdf() {
            intentPdf = null
        }
    }

    companion object {
        const val HOST = WebViewAssetLoader.DEFAULT_DOMAIN
    }
}

/**
 * The browser freezes a page five minutes after it is hidden: timers, storage and
 * workers all stop, so a diagram scan would stop too. While a book is being read
 * this WebView keeps telling the browser its window is visible (the foreground
 * service keeps the app itself running); when reading ends it reports the real state.
 */
class ScanWebView(context: android.content.Context) : WebView(context) {
    var keepRunning = false
        set(on) {
            if (field == on) return
            field = on
            if (!on) super.onWindowVisibilityChanged(windowVisibility)
        }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(if (keepRunning) android.view.View.VISIBLE else visibility)
    }
}

object BuildConfigHelper {
    fun isDebuggable(a: ComponentActivity) =
        (a.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
}
