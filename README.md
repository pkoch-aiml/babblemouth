# Babblemouth

A local helper for Towers of Babble: a personal word dictionary, plus a finder for the words your tray can make.

    python server.py

This opens http://127.0.0.1:8765/. It needs Python 3 and nothing else.

- `data/dictionary.db` holds your dictionary and the words marked unplayable (SQLite). Copy this file to back it up.
- `data/words.txt` is the candidate word list, one lowercase word per line. It is the
  public-domain ENABLE list cut to 3 to 15 letters, not the game's own list.
- Stats are stored without the mastery bonus. The 40% boost is applied on display,
  to positive values only (for Harvest Interval, negative values only).
