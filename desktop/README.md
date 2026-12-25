# ExileLens — Path of Exile 2 Native Windows Desktop Overlay (v2.1)

100 % lokale Windows-Desktop-App (Electron) für Path of Exile 2 — kein Browser, kein Remote-Vision-Server, kein API-Key nötig.

## Funktionen
- **Alle Preise immer in Divine (`div`)**: Overlay-Stack-Tags direkt am unteren Rand der Item-Icons, alle Tab- & Unter-Tab-Summen, Stückpreise und das Summary werden durchgängig in Divine angezeigt.
- **Alle 11 Special Tabs + Unter-Tabs**: Currency, Fragments, Augments (Runes, Soul Cores, Idols), Gems (Uncut & Lineage), Breach, Ritual, Abyss, Delirium, Essence, Expedition und Flask & Charms (`1×2` Flasks & `1×1` Charms).
- **Normale (`12×12`) & doppelt große Quad Stash Tabs (`24×24`)**: Erkennt auch Currency, Essences, Fragments und Jewels in normalen & Quad-Tabs mit automatisch angepasster Icon- & Zahlen-Erkennung.
- **Automatische Liga- & Item-Erkennung**: Liest stündlich die aktuelle PoE2-Liga und alle neuen League-Items automatisch von `poe.ninja`, lädt offizielle Item-Icons in den lokalen Cache und puffert Preise für den Offline-Betrieb (`%APPDATA%\ExileLensCache`).
- **Summary für alle Items ≥ 1 Divine**: Frei belegbarer globaler Hotkey (`F9`), verschiebbares PoE2-Fenster mit gespeicherter Bildschirmposition.
- **Automatischer Startup-Updater**: Prüft direkt beim App-Start und alle 30 Minuten dein GitHub-Repository (`benutzername/repo`) und lädt & installiert neue Versionen selbstständig (Git-Push/ZIP-Installation sowie GitHub Releases Portable `.exe`), ohne deinen lokalen Cache zu überschreiben.

## Start unter Windows 10 / 11
1. Stelle Path of Exile 2 in den Grafik-Optionen auf **Fenstermodus (Vollbild)**.
2. **Portable `.exe`**: Einfach `ExileLens-PoE2-Portable.exe` direkt starten (keine Installation nötig).
3. **ZIP-Quellpaket**: Entpacken und `START_EXILELENS.bat` starten (oder mit `BUILD_EXE.bat` selbst eine portable `.exe` bauen).
