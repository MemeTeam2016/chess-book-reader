# Setup guide

This guide takes you from nothing to reading your first chess book. You don't need any
technical knowledge: just an Android phone and a chess book saved as a PDF file.

The app was made for a Google Pixel 8. It should work on any phone with **Android 12 or newer**.
It does not work on iPhones.

---

## Part 1: Install the app

The app isn't in the Google Play Store, so you download it from this page and install it
yourself. Android calls this "installing an unknown app". Your phone warns you about it
because anyone can put an app on the internet. This app has no access to the internet at
all, and all of its code is on this page for anyone to check.

### Step 1: Download the app

1. On your phone, open this page in **Chrome**:
   **https://github.com/MemeTeam2016/chess-book-reader/releases/latest**
2. Scroll down to **Assets** and tap **ChessBookReader.apk**.
3. If Chrome asks whether to keep or download the file, tap **Download**.

### Step 2: Open the downloaded file

1. When the download finishes, tap **Open** at the bottom of the screen.
   If you missed it, open the **Files** app, go to **Downloads** and tap **ChessBookReader.apk**.
2. The first time, Android says something like *"For your security, your phone currently isn't
   allowed to install unknown apps from this source."*
   - Tap **Settings**.
   - Turn on **Allow from this source**.
   - Tap the back arrow to return.

### Step 3: Install

1. Tap **Install**.
2. Google Play Protect may show a warning such as *"Unsafe app blocked"* or offer to scan the app,
   because it doesn't recognise the app. Either choice is fine:
   - Tap **Scan app** (or **Send**) and wait, then **Install**, or
   - Tap **More details**, then **Install anyway**.
3. When it says **App installed**, tap **Open**. You'll also find **Chess Books** on your home
   screen or in your app list, with a knight and blue bookmark icon.

> Optional: after installing, you can turn **Allow from this source** off again for Chrome
> (Settings → Apps → Chrome → Install unknown apps).

---

## Part 2: Add your first book

The app opens on your **library**, the list of your books. It is empty at first.

1. Tap **Add book** at the top.
2. Your phone's file picker opens. Find your PDF (it's usually under **Downloads**) and tap it.
3. The book opens.

**Another way:** in the Files app, Google Drive or your email, tap a PDF, choose **Open with**
(or **Share**), then pick **Chess Books**.

The app keeps its own copy of the book, so you can delete or move the original afterwards.

---

## Part 3: Let the app read the diagrams

When you add a book, the app looks through every page and reads the chess diagrams, so that
it knows which pieces stand on which squares.

- The first time, Android asks whether Chess Books may send you notifications. Tap **Allow**,
  so you can see its progress in your notifications while you use other apps.
- A message at the bottom shows that it's reading the diagrams. Swipe it sideways or down to
  hide it.
- The **♞ chip** at the top shows how far it has got. Tap it to see the progress. In the library,
  each book shows its progress too.
- It starts with the pages you're looking at, then works through the rest of the book.
  You don't need to keep the book open: it carries on while you read another book, switch to
  other apps or turn the screen off.
- **Don't close Chess Books from your recent apps** (swiping it away) until it reaches 100%.
  If you do, it carries on from where it stopped next time you open the app.
- Books are read one at a time. The others show *"Diagrams: waiting to be read"* until their turn.
  The book you open goes first.
- After the last page the app checks all the diagrams against each other (*"Checking diagrams"*). In a
  book with many diagrams this takes a while too. When it's done, the book shows how many diagrams it
  found. Each book is only read once.

When a diagram has been read, a **green outline** appears around it. An **orange dashed outline**
means the app thinks it may have misread that diagram (you can fix it, see Part 5).

---

## Part 4: Read

- **Scroll** up and down to turn pages. **Pinch** to zoom in or out.
- The **page number** chip at the top (e.g. *12/240*) lets you jump to any page.
- The **magnifying glass** searches the book's text. Type a word or phrase; every match is highlighted and the current one is orange. Use the **⌃ ⌄** arrows (or the keyboard's search key) to go through them, and **×** to close. Books that are only scanned pictures of pages have no text to search, and the search box says so.
- The app remembers your page and zoom for every book.
- The **screen stays on** while the app is open, so it won't go dark while you're thinking.
- The **back arrow** (top left, or your phone's back gesture) takes you to your library.

### Turning the phone sideways

Turn the phone sideways and the app fills the whole screen. Android's status bar and the
app's top bar are hidden.

- **Tap the page once** to bring the top bar back. It hides itself after a few seconds.
- To see Android's own bars, swipe in from the edge of the screen.

### Colours

Tap the **half-filled circle** at the top to change how pages and boards look:

- **Pages:** Day, Paper, Sepia, Night, Amber night (no blue light, good for bedtime), and more.
  Most have an **Intensity** slider.
- **Quick switch** flips between Day and the last other mode you used.
- **Board:** choose the colours of the analysis board's squares.

---

## Part 5: Analyse a diagram

### Open a diagram on the board

**Double-tap any diagram.** The screen splits: the book stays on top (or on the left when the
phone is sideways) and the diagram's position appears on a board below.

- **Resize** the two halves by dragging the bar between them.
- **Close the board** with the **✕** at the top of the board, or with the back button.
- Tap the **board icon** in the top bar to open an empty board without a diagram.

### Play through moves

- **Drag a piece** to make a move. Try different ideas: the app keeps each side line.
- Use the arrows under the board: **⏮** start, **◀** back one move, **▶** forward one move,
  **⏭** to the end.
- **⟲** goes back to the diagram and clears your moves.
- The **flip** button turns the board round so Black is at the bottom.

### Ask the computer (Stockfish)

Tap the **SF** chip to switch the chess engine on or off.

- A bar at the side shows who is better.
- Below the board you see the engine's three best lines. Tap a line to play its first move.
- The engine stops after a while to save your battery. Make a move to start it again.

### Open the position on Lichess

Tap **Lichess ↗** to open the current position on the Lichess website's analysis board.
The engine there starts switched off, so you can think for yourself first. This is the only
feature that needs an internet connection: it opens in your web browser.

### Fix a misread diagram

If the board doesn't match the book, tap the **pencil (✎)** to edit the position:

- Pick a piece from the row of pieces, then tap squares to place it.
- Pick the **🗑 bin**, then tap squares to empty them. You can also drag pieces off the board.
- Set **whose move it is** and the **castling** rights (K, Q, k, q) if needed.
- **⟳ 180°** turns the position round, for books that draw diagrams from Black's side.
- **Clear** empties the board; **Start** sets up the normal starting position.
- Tap **Done** to keep your changes, or **Cancel** to throw them away. Your correction is saved,
  so that diagram opens correctly from now on.

---

## Part 6: Managing your books

- Your **library** lists every book you've added. Tap one to open it where you left off.
- To **remove** a book, tap the **bin icon** next to it in the library and confirm. This deletes the
  app's copy, your place in it and your diagram fixes. Any PDF elsewhere on your phone isn't touched.

### Back up your library

A backup saves everything in one file: your books, reading places, diagrams and fixes. You need one if
you lose or reset your phone, or uninstall the app.

1. At the bottom of the library, tap **Back up**.
2. Choose where to keep it (Google Drive is a good place, as it survives losing the phone) and tap **Save**.
3. Wait for the message *"Backup saved and checked"*.

A backup doesn't update itself, so make a new one now and then.

To get everything back, tap **Restore** and pick the backup file. Books you already have are kept, so it's
safe to do at any time.

---

## Updating the app

When there's a new version:

1. Download the new **ChessBookReader.apk** from the same page as in Part 1.
2. Open it and tap **Update** (or **Install**).

Your books, reading places and fixes are all kept.

> ⚠️ **Don't uninstall the app to update it.** Uninstalling deletes all your books, reading
> places and diagram fixes from the app. If you have to uninstall it, make a backup first (Part 6).

---

## Something not working?

| Problem | What to do |
|---|---|
| *"App not installed"* when installing | Make sure you have enough free space, and that the phone is on Android 12 or newer (Settings → About phone → Android version). |
| I can't find the downloaded file | Open the **Files** app and look under **Downloads**. |
| Double-tapping a diagram does nothing | The app hasn't read that page yet. Check the ♞ chip, wait a little and try again. |
| The board shows the wrong position | Fix it with the pencil (✎), see Part 5. |
| A book won't open: "password-protected" | The PDF is locked. Remove the password on a computer first (for example by printing it to a new PDF). |
| A diagram is never outlined | Some diagrams (very small, unusual styles or photos of pages) can't be read. Open an empty board with the board icon and set the position up with the pencil (✎). |
| A book says *"The PDF is missing"* | Add the same PDF again. Your place and fixes are still there. |
| The top bar is gone | You're holding the phone sideways. Tap the page once. |

---

## Privacy

The app has no permission to use the internet. Your books never leave your phone, unless you save a backup
somewhere else yourself. (If Android's own backup to your Google account is on, it may include the app's list
of books and reading places, but never the books.)
Otherwise, the only time anything goes online is when you tap **Lichess ↗**, which opens your web
browser with the board position (no book text, no personal details).

Want to build the app yourself from the source code? See the [README](README.md).
