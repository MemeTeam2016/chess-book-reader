# Chess Book Reader

An Android app (built for a Pixel 8) for reading chess books in PDF form. Double-tap a
diagram and it opens on an analysis board below the page. The text stays readable above it.

**New here? The [setup guide](SETUP.md) explains how to install and use the app step by step,
no technical knowledge needed.**

## Use it in a browser
**https://memeteam2016.github.io/chess-book-reader/** is the same reader as a website. Drop a PDF on
the page and click its diagrams. The PDF is never uploaded: the diagram reader and Stockfish run in the
browser, and books are kept in that browser's storage (clearing its site data removes them; there is no
backup button there yet). The first book downloads the diagram reader, about 45 MB.

With a mouse, one click opens a diagram, and the wheel over the board steps through your moves. Keys: ← → step through moves (or turn pages with no board
open), Home/End first/last move, F flips the board, S swaps the book and the board, Esc closes it, Ctrl +/− or Ctrl + wheel zooms, Ctrl+F searches.

## Features
- **Library** of your PDFs, each remembering where you were: page, scroll position and zoom.
  The app starts on the library; tap a book to carry on where you left off.
- **Open PDFs** with the *Open PDF* button, or *Open with → Chess Books* / *Share* from Files,
  Drive, Downloads etc. Books are copied into the app's storage.
- **Diagram reading.** [pdf2fen](../pdf2fen) runs in the background on Pyodide. It starts with
  the pages near where you are, then scans the rest of the book. Results are kept, so each book
  is scanned only once. Books are read one at a time, the one you open first; reading carries on
  in the background (another app, screen off) with a progress notification. Green outlines mark diagrams it has read; orange dashed ones are
  readings that look wrong. The ♞ chip shows progress.
- **Double-tap a diagram** to open it on the board. The PDF and the board share the screen
  half and half. Drag the bar between them to resize (double-click it to reset). The board
  stays square. In landscape they sit side by side. The ⇄ button swaps their places.
- **Analysis board** (chessground + chess.js): play moves; side lines are kept as variations;
  ⏮ ◀ ▶ ⏭ to step through; ⟲ goes back to the diagram.
- **Stockfish 19 lite** (single-threaded WebAssembly): the *SF* chip toggles it, and every diagram opens with it off. It shows an
  eval bar and the top three lines; tap a line to play its first move. It searches to depth 24
  and then stops, to save battery.
- **Board editor** (✎) for misread diagrams. Pick a piece (or 🗑) and tap squares, or drag
  pieces off the board. You can also set side to move and castling, turn a diagram drawn from
  Black's side round (⟳ 180°), or paste a FEN. Corrections are saved for that diagram.
- **Lichess ↗** opens the current position on the Lichess analysis board, where the engine
  starts off (the same link as the Woodpecker trainer).
- **Search** the book's text (🔍): all matches highlighted, with next/previous and a count. Scanned books without a text layer can't be searched; the box says so.
- **Back up / Restore** (bottom of the library): the whole library in one zip file: PDFs, reading places,
  diagram scans and corrections. Restoring merges: nothing already in the library is lost.
- **Screen stays on** while the app is open.
- Android back: closes the search bar, then the editor, then the board, then the book.

## Layout
```
web/            the app (plain ES modules, no build step)
  js/app.js       library, PDF reader (pdf.js PDFViewer), double-tap, split view
  js/board.js     analysis board, move tree, editor, engine panel, Lichess link
  js/engine.js    Stockfish worker wrapper
  js/scan-worker.js  pdf2fen on Pyodide, scanning pages near you first
  js/store.js     books, files, scans, edits: files on Android (Library.kt), IndexedDB in a browser
  py/bookscan.py  thin driver around pdf2fen (keeps, and can save, each board's cut-out pieces)
  py/faster.py    pdf2fen's two slowest parts, done faster with the same results
  vendor/         third-party files (made by `npm run vendor`)
android/        WebView wrapper (Kotlin). Library.kt keeps the library as files, not in the WebView's
                database: the WebView can reset that, and once did, taking every book with it.
                Serves web/ from assets at https://appassets.androidplatform.net
tools/          vendor.mjs (copies dependencies), pages.mjs (builds and publishes the website), serve.mjs (desktop test server)
```

## Building
Needs Node, JDK 17 and the Android SDK (`C:\Android\Sdk`, platform 34, build-tools 34).
```powershell
npm install
npm run vendor          # pdf.js from npm; chess.js, chessground, Stockfish, Pyodide from ..\woodpecker\vendor; pdf2fen.py from ..\pdf2fen
cd android
$env:JAVA_HOME = "C:\Program Files\Java\jdk-17.0.2"
.\gradlew.bat assembleRelease # app\build\outputs\apk\release\app-release.apk (everyday use)
.\gradlew.bat assembleDebug   # app\build\outputs\apk\debug\app-debug.apk   (WebView debugging on)
```
Install on the phone with `adb install -r app\build\outputs\apk\debug\app-debug.apk`, or by
copying the APK to the phone and opening it.

Test in a desktop browser with `npm run serve`, then go to http://127.0.0.1:8131/.
To publish the website, commit, then run `node tools/pages.mjs --push` (it replaces the `gh-pages` branch).
For debugging, `window.__cbr` exposes the viewer, current book and board.

## Open-source parts
pdf.js (Apache-2.0), chessground (GPL-3.0), chess.js (BSD-2), Stockfish 19 / stockfish.js (GPL-3.0),
Pyodide (MPL-2.0) with NumPy, OpenCV, PyMuPDF (AGPL-3.0) and python-chess (GPL-3.0), and the
pdf2fen diagram reader. None of these are in this repository: `npm run vendor` copies them into
`web/vendor` (pdf.js from npm, the rest from a clone of
[Woodpecker](https://github.com/MemeTeam2016/woodpecker) next to this folder), each with its licence.

## Licence
The code in this repository is released into the public domain under [the Unlicense](LICENSE):
use it for anything, no conditions. The third-party parts above keep their own licences, so a
built APK, which bundles them, falls under GPL-3.0/AGPL-3.0 if you pass it on.
