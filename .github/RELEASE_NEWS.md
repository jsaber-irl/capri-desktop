### Voice effects

The hub's voice card now has pitch, speed, robot and glitch controls, a **No processing** switch and two optional voice layers (one higher, one lower, off by default). Every change is saved immediately in `config.json` and survives a restart. Pitch and speed also apply to the system voice; robot, glitch and layers need an audio engine such as Piper or a cloud voice. The same settings open from **Voice → Voice settings…** in the tray.

### File reader, image editor and PDF pages

- **PDF:** opens in the file window page by page, with page navigation, a page number field and zoom. Each page can be turned a quarter at a time or removed, then saved as a new `<name>-modifie.pdf` through a native dialog; the original is never written. Local pdf.js and pdf-lib only.
- **Images:** zoom, quarter-turn rotation and horizontal mirror, plus **Copie PNG…** which saves the result as a PNG copy beside the original.
- **Text:** full-width reading mode (`⤢`, Escape to leave) and a persistent text size (`A−`/`A+`, `⌘+`/`⌘−`).
- **Journal:** **Capri’s actions → View the action journal…**, above **Clear the journal**, opens a read-only window with outcome filters and a text filter over the last 500 entries.

### Desktop Action Guard (clicks and typing)
The confirmed click path of **Allow desktop control** and text typed into another window now run behind one local guard.

- **Profiles:** Locked, Cautious (20 actions an hour), Normal (60), Autonomous (200) and Unlimited (no hourly cap, still journaled and still stopped by the global switch), saved in `actionProfile`.
- **Limits:** an hourly allowance on executed actions and screen rectangles where clicks are always refused (`actionExclusions`). Draw one from **Capri’s actions → Define an exclusion zone…** in the tray: the primary screen dims, drag the area to protect, Escape cancels. A refusal explains which rule stopped it.
- **Global stop:** `Ctrl+Alt+X` or the tray's **Actions** submenu cancels the pending proposal, stops the virtual cursor, puts back a window being held by possession and refuses further clicks, typing or grabs until you resume.
- **Journal:** every attempt records its kind, origin, short target label, outcome and reason in `action-journal.json` (at most 500 entries, mode 0600). **Export…** in the journal window writes those six fields to a dated JSON copy (mode 0600) chosen in a native dialog. No page text, typed values, file contents or keys are written.
- **Undo:** volume changes made through her chat and window placements from **arrange** keep their previous state for five minutes; **Undo the last action** in the tray puts it back, even while actions are stopped. Undo is journaled and does not consume the hourly allowance.
- **Refusals:** a stopped guard, the **Locked** profile and the hourly limit each explain themselves; they no longer share one message.
- **Coverage:** desktop-control clicks and the `hands:type`/`hands:prepare` typing path, the latter checked only while typing is enabled. The click guard is checked before screen capture, before a proposal and again before the adapter runs; typing is checked before the helper starts. Window possession is released and blocked by the global stop; PC-care and other system actions keep their own confirmations.
- **Not covered yet:** multi-step jobs and PC-care actions; they are not journaled, and only volume and window placements can be undone.

### Memory retention by category

**Data and privacy** can now keep facts, preferences, goals and notes for different durations instead of one global policy. Choose a category, choose a duration (or **Hériter de la politique générale**), then **Aperçu** to count what would expire without deleting anything. **Appliquer la politique** asks before removing entries; each structured memory also shows its calculated expiry date in the inventory.

### Data Mod Export
Installed palette, accessory and music mods can be exported from **General settings → Mods**. Capri re-validates the mod, refuses to overwrite an existing file, and writes the same data-only `.capri-mod` JSON that the importer accepts.