import pytest


@pytest.fixture(autouse=True)
def _no_lyrics_disk_cache(monkeypatch):
    """The lyrics tests fake the network; the saved-on-disk cache (lyrics_store.py) must not leak real files or answers
    from one test into the next. test_lyrics_store.py switches it back on, inside a temporary folder."""
    monkeypatch.setenv("LYRA_LYRICS_CACHE", "0")
