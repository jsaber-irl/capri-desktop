### Rock paper scissors

**Capri’s games → Rock paper scissors** — also from the circular menu’s games list, the chat’s game list and a request such as « on joue à pierre-feuille-ciseaux ? » — opens a 540×520 card where one click plays a round: she answers with her move, the round is narrated (« Pierre bat Ciseaux : tu marques un point »), and the first to three points wins the match. The score keeps your points, hers and the draws for the series, **Nouvelle partie** starts over, and each round reaches her presence so she reacts to a win, a loss or a draw.

### Deletion receipts

**Data and privacy** now keeps a receipt for every deletion — a category, one entry, an applied retention policy or a full purge — and shows the newest one above the purge controls: date, operation, category, counts and the files that were removed. **Exporter le reçu…** writes a dated JSON copy (mode 0600) and refuses to overwrite an existing file. Receipts are bounded to 20, list relative paths only, and never contain a stored value, so the proof that something was deleted cannot reveal what it was.

### Music player memory

The mini-player remembers the reader it last used and where the sound was, so reopening the card offers **Reprendre à 1:23** instead of starting from nothing. It is a small record in the card’s own storage (a reader name, a catalog id and a position), written every few seconds while playing; it never starts playback by itself and never opens the window.

### One refusal, one sentence

Refusals across the app now come from a single table (`src/main/refusals.js`, French, English and Russian): a locked profile, a global stop, the hourly limit, an excluded screen area, an expired session, a missing permission or an unavailable platform read the same sentence wherever they are raised — the click gate, typing, window possession, the PC adapters and the chat. A PC action with no adapter on this system is refused by name instead of failing silently or looking like a success, and the same wording now reaches the chat instead of a generic failure line.

- **Limits:** an hourly allowance on executed actions and screen rectangles where clicks are always refused (`actionExclusions`). A stretch of allowed actions also ends after `actionMaxMinutes` (60 minutes by default, **Capri’s actions → Maximum duration of a session**, 0 for none) and must then be resumed explicitly. Draw one from **Capri’s actions → Define an exclusion zone…** in the tray: the primary screen dims, drag the area to protect, Escape cancels. A refusal explains which rule stopped it.
- **Refusals:** every rule comes from one shared table (`src/main/refusals.js`, French, English and Russian): a stopped guard, the **Locked** profile, the hourly limit, an excluded screen area and an expired session each explain themselves, and a window she cannot take now says why.