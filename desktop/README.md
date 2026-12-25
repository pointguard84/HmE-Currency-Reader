# ExileLens — Echte Windows Desktop-Overlay App für Path of Exile 2

Dies ist die native **Windows-Desktop-App (Electron)** mit echtem transparentem **Always-on-Top Click-Through Overlay**, das direkt über Path of Exile 2 liegt – genau wie Awakened PoE Trade.

## Schnellstart (Windows)

1. Stelle **Path of Exile 2** in den Grafik-Einstellungen auf **Fenstermodus (Vollbild)** (*Windowed Fullscreen*).
2. Entpacke diese ZIP-Datei in einen beliebigen Ordner (z. B. `C:\ExileLens`).
3. Starte **`START_EXILELENS.bat`** per Doppelklick.
   - Beim ersten Start wird automatisch die Electron-Desktop-Runtime installiert (benötigt [Node.js LTS](https://nodejs.org)).
   - Optional: Mit **`BUILD_EXE.bat`** kannst du dir direkt eine eigenständige `ExileLens PoE2 Overlay.exe` bauen.

## Bedienung direkt im Spiel

- **Erfassungsbereich auf deinem Bildschirm wählen**: Klicke im Steuerfenster (oder System-Tray) auf **„Erfassungsbereich wählen“** und ziehe direkt über deinem PoE2-Stash ein Rechteck auf.
- **Automatische Special-Tab-Erkennung**: Sobald du in PoE2 einen Special Tab (Currency, Abyss, Jewels, Delirium, Essences, Breach/Fragments, Ritual, Gems) öffnest, erkennt ExileLens automatisch den Tab-Wechsel, liest Items + Stückzahl aus, zeichnet die Chaos-Werte **klein am unteren Rand jedes Item-Icons direkt über PoE2** und speichert den Tab lokal.
- **Verschiebbares Top-20 Summary (`F9`)**: Drücke jederzeit im Spiel **`F9`** (oder deinen eigenen Hotkey aus den Einstellungen). Das Top-20 Summary mit Gesamtwert erscheint direkt über dem Spiel, lässt sich frei verschieben und merkt sich seine Position.
- **Offline-Schutz & Stündliche Preise**: Die aktuelle Liga und alle Preise werden automatisch stündlich über die `poe.ninja` PoE2-API aktualisiert und lokal unter `%APPDATA%\ExileLens` zwischengespeichert.
