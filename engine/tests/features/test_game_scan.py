"""Tests for engine/features/games/game_scan.py: a fake Steam / Epic / folder library is built in a temp folder.

    python -m pytest engine/tests/features/test_game_scan.py
"""
import json
import tempfile
import unittest
from pathlib import Path

from engine.features.games import game_scan


def _exe(path: Path, size: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)


class BestExeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(self.tmp, ignore_errors=True))

    def test_biggest_real_exe_wins_and_junk_is_ignored(self):
        g = self.tmp / "CoolGame"
        _exe(g / "CoolGame.exe", 5000)
        _exe(g / "UnityCrashHandler64.exe", 9000)
        _exe(g / "_redist" / "vc_redist.x64.exe", 20000)
        _exe(g / "unins000.exe", 30000)
        self.assertEqual(game_scan.best_exes(g), ["coolgame.exe"])

    def test_unreal_game_picks_the_shipping_exe_even_when_a_stub_is_bigger(self):
        g = self.tmp / "UEGame"
        _exe(g / "UEGame.exe", 90000)
        _exe(g / "Game" / "Binaries" / "Win64" / "UEGame-Win64-Shipping.exe", 5000)
        self.assertEqual(game_scan.best_exes(g), ["uegame-win64-shipping.exe"])

    def test_a_folder_without_a_game_gives_nothing(self):
        g = self.tmp / "Docs"
        _exe(g / "readme.txt", 10)
        _exe(g / "setup.exe", 10)
        self.assertEqual(game_scan.best_exes(g), [])
        self.assertEqual(game_scan.best_exes(self.tmp / "missing"), [])


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(self.tmp, ignore_errors=True))

    def _steam(self):
        steam = self.tmp / "Steam"
        lib2 = self.tmp / "Library2"
        apps = steam / "steamapps"
        apps.mkdir(parents=True)
        (apps / "libraryfolders.vdf").write_text('"libraryfolders"\n{\n "0" { "path" "%s" }\n "1" { "path" "%s" }\n}\n' % (steam, lib2))
        (apps / "appmanifest_1.acf").write_text('"AppState"\n{\n "name"\t\t"Cool Game"\n "installdir"\t\t"CoolGame"\n}\n')
        _exe(apps / "common" / "CoolGame" / "CoolGame.exe", 5000)
        (apps / "appmanifest_2.acf").write_text('"AppState"\n{\n "name"\t\t"Steamworks Common Redistributables"\n "installdir"\t\t"Steamworks Shared"\n}\n')
        _exe(apps / "common" / "Steamworks Shared" / "tool.exe", 5000)
        (lib2 / "steamapps").mkdir(parents=True)
        (lib2 / "steamapps" / "appmanifest_3.acf").write_text('"AppState"\n{\n "name"\t\t"Second Library Game"\n "installdir"\t\t"Second"\n}\n')
        _exe(lib2 / "steamapps" / "common" / "Second" / "second.exe", 7000)
        return steam

    def test_steam_reads_every_library_and_skips_redistributables(self):
        games = game_scan.scan_steam(self._steam())
        self.assertEqual(sorted((g["name"], g["exe"]) for g in games),
                         [("Cool Game", "coolgame.exe"), ("Second Library Game", "second.exe")])
        self.assertTrue(all(g["source"] == "Steam" for g in games))

    def test_epic_manifests(self):
        man = self.tmp / "Manifests"
        man.mkdir()
        loc = self.tmp / "Epic" / "Fort"
        _exe(loc / "FortGame" / "Binaries" / "Win64" / "FortGame-Win64-Shipping.exe", 5000)
        (man / "a.item").write_text(json.dumps({"DisplayName": "Fort Game", "InstallLocation": str(loc)}))
        (man / "b.item").write_text(json.dumps({"DisplayName": "Gone", "InstallLocation": str(self.tmp / "nope")}))
        (man / "c.item").write_text("not json")
        games = game_scan.scan_epic(man)
        self.assertEqual([(g["name"], g["exe"], g["source"]) for g in games], [("Fort Game", "fortgame-win64-shipping.exe", "Epic")])

    def test_game_folders(self):
        root = self.tmp / "Games"
        _exe(root / "Alpha" / "alpha.exe", 3000)
        _exe(root / "Beta" / "bin" / "beta.exe", 3000)
        (root / "Empty").mkdir()
        games = game_scan.scan_folders([root, self.tmp / "missing"], "Games folder")
        self.assertEqual([g["exe"] for g in games], ["alpha.exe", "beta.exe"])


class MergeTests(unittest.TestCase):
    G = [{"name": "A", "exe": "a.exe", "source": "Steam"}, {"name": "B", "exe": "valorant-win64-shipping.exe", "source": "Riot"},
         {"name": "C", "exe": "c.exe", "source": "Epic"}]

    def test_adds_only_new_games_and_keeps_what_was_there(self):
        text, added = game_scan.merge("cs2.exe, Valorant-Win64-Shipping", self.G)
        self.assertEqual(text, "cs2.exe, Valorant-Win64-Shipping, a.exe, c.exe")
        self.assertEqual([g["exe"] for g in added], ["a.exe", "c.exe"])

    def test_empty_list_and_a_second_scan_adds_nothing_new(self):
        text, added = game_scan.merge("", self.G)
        self.assertEqual(len(added), 3)
        text2, added2 = game_scan.merge(text, self.G)
        self.assertEqual((text2, added2), (text, []))

    def test_dedupe_keeps_one_entry_per_exe_sorted_by_name(self):
        dup = [{"name": "Zed", "exe": "z.exe", "source": "Steam"}, {"name": "Alpha", "exe": "a.exe", "source": "Epic"},
               {"name": "Zed again", "exe": "z.exe", "source": "GOG"}]
        self.assertEqual([g["name"] for g in game_scan.dedupe(dup)], ["Alpha", "Zed"])


if __name__ == "__main__":
    unittest.main()
