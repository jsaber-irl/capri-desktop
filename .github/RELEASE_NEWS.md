### What her voice is doing, and what to do about it

**Voice settings** now carries **Diagnostics vocaux**: the engine she is using, whether the local ones are installed and which device they picked, how much room the voice cache takes, how long the last sentence took and how fast the last download went, and the last twenty problems in plain words. The panel never holds what she said, a key or an address — only codes, counts and dates. When the engine cannot work, the panel offers **Passer à …** with the next voice that can (Piper, then the system voice), and the overlay says it out loud once, with the voice it fell back to.

### Talking over her

Speak while she is speaking and she stops at once: the line is dropped rather than resumed later, and your turn starts in the same breath. If you change microphone during a conversation — or the device disappears — she says so, in your language, and reopens the stream instead of holding a dead one. And a synthesis that never starts is now a bounded wait (fifteen seconds) rather than an endless silence: after it, the system voice speaks.

### A first voice choice you can make in one screen

The preparation window's voice step is now **Ma voix**, with three answers: the free system voice, a model that runs on this computer, or a cloud voice. Fine settings stay one button away, and she records the answer (`voiceFirstDone`) so she stops asking.

### PC care that stops when you stop it

The one global stop — `Ctrl+Alt+X`, or **Capri's actions → Stop** — now interrupts a running job between its steps: a cleanup, a duplicate scan, a saved setup, a rescue, game mode (putting back the apps it closed), an update in progress (the package-manager child is stopped, finished installs are kept) and the main menu's **Remove everything she installed**. The answer is the same sentence as any other refusal, the journal records it as cancelled, and nothing already done is claimed as a success. A stopped user can still ask read-only questions about the PC — space, heat, updates — and is refused anything that changes it.

### More things you can take back

**Undo the last action** covers much more than volume and window placement: brightness, microphone mute, default audio output, the Wi-Fi and Bluetooth radios, a window moved to another screen, minimise-all, light/dark theme, game mode, a startup app you switched, and a saved setup you overwrote. Twenty inverses, five minutes, kept in memory only, and an action that was refused registers nothing to undo.

### One sentence for every refusal

Everything that can say no now says it the same way: the PC adapters, the cleanup tools, the saved setups, the device settings and their settings/snippet/power paths return the shared sentence (French, English, Russian) instead of a bare failure the chat had to guess at. A permission, a missing adapter, a busy helper, or something that is not hers to remove each read differently, and the chat repeats that sentence rather than announcing the action as done.

### Screen memory, only when you ask

**Data and privacy** has a **Mémoire d'écran** card: one capture, on your request, with a label you choose. It is written as a JPEG (mode 0600, in a folder of its own), listed with its date, size, provenance and the expiry your retention gives it, deletable one at a time or with its category, counted by the full purge, and recorded in the deletion receipt (relative names only, never the picture). Periodic vision cannot write it: it only exists through that button, which asks once and names the folder and the retention. A picture without a valid entry is reported as an orphan and can be removed.

### Mods you can see, and appearances you can stack

Each mod in the circular menu's **Mods** tab now shows a real preview: her own silhouette tinted with the palette, the accessory at the place it will take on her, a badge for music modes. And a new data-only appearance format, `.capri-skin`, brings **stackable layers**: 1 to 8 PNG layers at her own sprite size, additive or normal, one skin active at a time, imported, previewed, removed from the same tab. No code, no path, no address — only pixels, validated one layer at a time, and a layer that fails to load leaves her exactly as she was.

### Your words for the games, and quieter reactions

**Commandes des jeux…** (circular menu → local games) lets you write the phrases that start a game, make a move, start over or stop, for every local game; yours are read before the built-in ones, in French, English and Russian, with `{n}` for the square or column. Next to it, **Réactions de partie** turns her short lines about a win, a loss or a streak off everywhere — and when they are on, she says at most one every twenty seconds, thirty a session.

### Music that knows what it is playing

The mini-player now takes its title, artist, artwork, playlist, position and duration from the page's own Media Session, across the browser readers, the native adapters and the Windows/Linux ones, with one shared reading of the numbers: a duration that arrives broken cannot make the card lie. **Fermer l'onglet** closes the tab that owns the sound — but only through an adapter that can prove it: on macOS the browser's tab list is read, only one tab with that exact address is accepted, the tab is closed by its position, and the list is read again before claiming success; duplicates close nothing, and a browser or system with no verifiable adapter says so instead of guessing. Windows goes through the existing automation helper on the foreground tab.

### Let the clicks through

**Cliquer au travers** (`Ctrl+Alt+T`, or the tray, next to **Hologram**) makes the pointer pass through her window to whatever is under it. Unlike Hologram she keeps living, and unlike a hidden window she stays visible: she simply stops taking clicks. It survives a restart and always comes back off from the same two places.

### A menu in six sections, and a keyboard that reaches everything

The tray is now **Capri AI**, **Système**, **Interaction**, **Apparence**, **Personnalité** and **Outils**, with help, goodbye and quit last — and an option that cannot work on this system says so ("Windows uniquement") instead of being a switch that does nothing. The main menu and the circular menu are fully usable from the keyboard: Tab and Shift+Tab through every control with focus kept inside the window, arrows and Home/End inside a group of choices, Enter and Space to pick, Escape to cancel an armed deletion, then close a panel, then close the window. Focus is visible everywhere, and the ring is a single tab stop you can walk with the arrows.

### What another language would cost

`npm run lang:audit` measures it from the sources rather than guessing: 2142 localised strings today (2092 in the tables, 50 inline triples), and no gap left between French, English and Russian. No new interface language was added in this release — the measurement comes first.