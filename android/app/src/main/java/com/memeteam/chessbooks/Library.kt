package com.memeteam.chessbooks

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * The library, as ordinary files in the app's private storage. (It used to live in
 * the WebView's database, which the WebView can reset, taking every book with it.)
 *
 *   files/books/ID.pdf            the book itself; ID is the start of its SHA-256
 *   files/library/ID.meta.json    name, reading position
 *   files/library/ID.scan.json    diagrams found
 *   files/library/ID.edits.json   positions corrected by hand
 *
 * A record is written to a new file, flushed to disk and then renamed into place, and
 * the version before it is kept as *.bak, so a crash at any moment leaves a good copy.
 * All work happens in order on one thread.
 */
class Library private constructor(private val app: Context) {
    private val books = File(app.filesDir, "books")
    private val records = File(app.filesDir, "library")
    private val staging = File(app.noBackupFilesDir, "restore")   // an opened backup, before it is merged
    private val io = Executors.newSingleThreadExecutor()
    private val events = ConcurrentLinkedQueue<String>()
    @Volatile private var writeError = ""

    /** called (on any thread) when there is an event for the page to take */
    @Volatile var onEvent: (() -> Unit)? = null

    init {
        io.execute {
            books.mkdirs(); records.mkdirs()
            staging.deleteRecursively()
            books.listFiles { f -> f.name.endsWith(PART) }?.forEach { it.delete() }
            records.listFiles { f -> f.name.endsWith(TMP) }?.forEach { it.delete() }
            // finish removals that were cut short
            records.listFiles { f -> f.name.endsWith(DELETED) }?.forEach { erase(it.name.removeSuffix(DELETED)) }
        }
    }

    private fun event(o: JSONObject) {
        events.add(o.toString())
        onEvent?.invoke()
    }

    fun takeEvent(): String? = events.poll()

    private fun why(e: Throwable) = when {
        app.filesDir.usableSpace < 50L * MB -> "the phone is out of space"
        e is java.io.EOFException || e is java.util.zip.ZipException -> "the file is damaged or incomplete"
        else -> e.message ?: e.javaClass.simpleName
    }

    // ---- reading

    /** every file in the library, as {"name": size} */
    fun list(): String = io.submit(Callable {
        val out = JSONObject()
        for (dir in listOf(books, records)) {
            val all = dir.listFiles() ?: throw IOException("the library folder can't be read")
            for (f in all) out.put(f.name, f.length())
        }
        out.toString()
    }).get()

    /** serves library/NAME and restore/NAME to the page */
    fun open(area: String, name: String): InputStream? {
        val json = JSON_FILE.matches(name.removeSuffix(BAK))
        if (!json && !PDF_FILE.matches(name)) return null
        val dir = if (area == "restore") staging else if (json) records else books
        return try { File(dir, name).inputStream() } catch (e: FileNotFoundException) { null }
    }

    // ---- writing

    fun save(name: String, json: String) {
        if (!JSON_FILE.matches(name)) return
        io.execute {
            try {
                val f = File(records, name)
                val tmp = File(records, name + TMP)
                FileOutputStream(tmp).use { it.write(json.toByteArray()); it.fd.sync() }
                if (f.exists()) f.renameTo(File(records, name + BAK))
                if (!tmp.renameTo(f)) throw IOException("could not replace $name")
            } catch (e: Exception) {
                Log.e(TAG, "saving $name", e)
                val first = writeError.isEmpty()
                writeError = why(e)
                if (first) event(JSONObject().put("type", "error").put("error", writeError))
            }
        }
    }

    /** waits until everything saved so far is on disk; "" or what went wrong since the last call */
    fun flush(): String = io.submit(Callable { writeError.also { writeError = "" } }).get()

    private var part: FileOutputStream? = null
    private var partId = ""

    /** a PDF arrives in pieces: begin, chunks, end. Each returns "" or what went wrong. */
    @Synchronized
    fun pdfBegin(id: String): String = attempt {
        if (!ID.matches(id)) throw IOException("bad book id")
        io.submit {}.get()   // let a removal of the same book finish first
        part?.close()
        partId = id
        part = FileOutputStream(File(books, id + PART))
    }

    @Synchronized
    fun pdfChunk(id: String, b64: String): String = attempt {
        val out = part
        if (out == null || id != partId) throw IOException("interrupted by another book")
        out.write(Base64.decode(b64, Base64.DEFAULT))
    }

    @Synchronized
    fun pdfEnd(id: String): String = attempt {
        val out = part
        if (out == null || id != partId) throw IOException("interrupted by another book")
        out.fd.sync(); out.close(); part = null
        val f = File(books, id + PART)
        if (hash(f) != id) { f.delete(); throw IOException("the copy didn't match the original") }
        if (!f.renameTo(File(books, "$id.pdf"))) throw IOException("could not store the book")
    }

    private fun attempt(f: () -> Unit): String = try { f(); "" } catch (e: Exception) {
        Log.e(TAG, "storing a book", e)
        val text = why(e)
        if (partId.isNotEmpty()) {
            try { part?.close() } catch (_: Exception) {}
            part = null
            File(books, partId + PART).delete()
            partId = ""
        }
        text
    }

    fun delete(id: String) {
        if (!ID.matches(id)) return
        io.execute {
            // the marker makes a removal that is cut short finish at the next start
            try { File(records, id + DELETED).createNewFile() } catch (_: IOException) {}
            erase(id)
        }
    }

    private fun erase(id: String) {
        if (!ID.matches(id)) return
        File(books, "$id.pdf").delete()
        for (k in KINDS) { File(records, "$id.$k.json").delete(); File(records, "$id.$k.json$BAK").delete() }
        File(records, id + DELETED).delete()
    }

    private fun hash(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { s ->
            val buf = ByteArray(1 shl 16)
            while (true) { val n = s.read(buf); if (n < 0) break; md.update(buf, 0, n) }
        }
        return md.digest().take(10).joinToString("") { "%02x".format(it) }
    }

    // ---- backup

    fun backup(to: Uri) = io.execute {
        try {
            // a damaged record goes in as its previous version
            val files = (records.listFiles() ?: throw IOException("the library folder can't be read"))
                .filter { JSON_FILE.matches(it.name) }
                .map { it.name to (if (isJson(it)) it else File(records, it.name + BAK)) }.filter { isJson(it.second) } +
                (books.listFiles() ?: throw IOException("the library folder can't be read"))
                    .filter { PDF_FILE.matches(it.name) }.map { it.name to it }
            val count = files.count { it.first.endsWith(".pdf") }
            val out = app.contentResolver.openOutputStream(to, "wt") ?: throw IOException("can't write there")
            ZipOutputStream(out.buffered(1 shl 16)).use { zip ->
                zip.setLevel(Deflater.BEST_SPEED)
                zip.putNextEntry(ZipEntry(MANIFEST))
                zip.write(JSONObject().put("app", app.packageName).put("format", 1).put("books", count).toString().toByteArray())
                zip.closeEntry()
                for ((name, f) in files) {
                    zip.putNextEntry(ZipEntry(name))
                    f.inputStream().use { it.copyTo(zip, 1 shl 16) }
                    zip.closeEntry()
                }
            }
            // read it back: a backup that can't be read is worse than none
            var n = 0
            val buf = ByteArray(1 shl 16)
            // (some cloud storage can't show a new file straight away: then it is only not checked)
            val back = try { app.contentResolver.openInputStream(to) } catch (e: Exception) { null }
            if (back != null) ZipInputStream(back.buffered(1 shl 16)).use { zip ->
                while (zip.nextEntry != null) { while (zip.read(buf) >= 0) { /* checks its CRC */ }; n++ }
            }
            if (back != null && n != files.size + 1) throw IOException("the backup came out incomplete")
            event(JSONObject().put("type", "backup").put("books", count).put("checked", back != null))
        } catch (e: Exception) {
            Log.e(TAG, "backup", e)
            try { DocumentsContract.deleteDocument(app.contentResolver, to) } catch (_: Exception) {}
            event(JSONObject().put("type", "backup").put("error", why(e)))
        }
    }

    private fun isJson(f: File) = try { JSONObject(f.readText()); true } catch (_: Exception) { false }

    /** unpacks and checks a backup; the page then merges it into the library */
    fun openBackup(from: Uri) = io.execute {
        try {
            staging.deleteRecursively(); staging.mkdirs()
            var ours = false
            val ids = sortedSetOf<String>()
            var damaged = 0
            ZipInputStream((app.contentResolver.openInputStream(from) ?: throw IOException("can't open that file")).buffered(1 shl 16)).use { zip ->
                while (true) {
                    val e = zip.nextEntry ?: break
                    val name = e.name
                    if (name == MANIFEST) {
                        val m = JSONObject(String(readLimited(zip, 100_000)))
                        ours = m.optString("app") == app.packageName
                        if (ours && m.optInt("format") > 1) throw IOException("it was made by a newer version of the app")
                        continue
                    }
                    // only names the library itself uses, so nothing can land outside the folder
                    val pdf = PDF_FILE.matches(name)
                    if (!pdf && !JSON_FILE.matches(name)) continue
                    if (!ours) break
                    val f = File(staging, name)
                    FileOutputStream(f).use { out -> copyLimited(zip, out, if (pdf) 400L * MB else 50L * MB); out.fd.sync() }
                    val id = name.substringBefore('.')
                    if (pdf && hash(f) != id) { f.delete(); damaged++ } else ids.add(id)
                }
            }
            if (!ours) throw IOException("it isn't a Chess Books backup")
            event(JSONObject().put("type", "restore").put("ids", JSONArray(ids)).put("damaged", damaged))
        } catch (e: Exception) {
            Log.e(TAG, "restore", e)
            staging.deleteRecursively()
            event(JSONObject().put("type", "restore").put("error", why(e)))
        }
    }

    private fun copyLimited(from: InputStream, to: OutputStream, max: Long) {
        val buf = ByteArray(1 shl 16)
        var total = 0L
        while (true) {
            val n = from.read(buf)
            if (n < 0) return
            total += n
            if (total > max) throw IOException("a file in it is too big")
            if (app.filesDir.usableSpace < 50L * MB) throw IOException("the phone is out of space")
            to.write(buf, 0, n)
        }
    }

    private fun readLimited(from: InputStream, max: Long) =
        java.io.ByteArrayOutputStream().also { copyLimited(from, it, max) }.toByteArray()

    /** moves a book's PDF from the opened backup into the library */
    fun adoptPdf(id: String): Boolean = ID.matches(id) && io.submit(Callable {
        File(staging, "$id.pdf").renameTo(File(books, "$id.pdf"))
    }).get()

    fun restoreDone() = io.execute { staging.deleteRecursively() }

    companion object {
        private const val TAG = "Library"
        private const val MB = 1024 * 1024
        private const val PART = ".part"
        private const val TMP = ".tmp"
        private const val BAK = ".bak"
        private const val DELETED = ".deleted"
        private const val MANIFEST = "chess-books-backup.json"
        private val KINDS = listOf("meta", "scan", "edits")
        private val ID = Regex("[0-9a-f]{20}")
        private val PDF_FILE = Regex("[0-9a-f]{20}\\.pdf")
        private val JSON_FILE = Regex("[0-9a-f]{20}\\.(meta|scan|edits)\\.json")

        @Volatile private var instance: Library? = null
        fun get(c: Context): Library = instance ?: synchronized(this) {
            instance ?: Library(c.applicationContext).also { instance = it }
        }
    }
}
