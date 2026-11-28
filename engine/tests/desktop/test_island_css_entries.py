"""The island has TWO entry points: main.ts (the real island) and preview.ts (the island inside Settings -> Look / Live Activities).

Both must load the same island stylesheets in the same order. When a css block is moved into a new file
(Tidy 5 b: notch.css = volume HUD + timer chip) and only main.ts imports it, the preview page shows the HUD
unstyled: "Speakers", a bare bar and a square Spotify tile spilling out of the pill. This test catches that.
"""
import re
import unittest
from pathlib import Path

ISLAND = Path(__file__).resolve().parents[3] / "desktop" / "src" / "windows" / "island"
STYLE_IMPORT = re.compile(r"""^\s*import\s+["']\./styles/([\w.-]+\.css)["']""", re.M)


def style_imports(name: str) -> list[str]:
    return STYLE_IMPORT.findall((ISLAND / name).read_text(encoding="utf-8"))


class IslandEntriesLoadTheSameCss(unittest.TestCase):
    def test_preview_imports_every_island_stylesheet_main_imports(self):
        main, preview = style_imports("main.ts"), style_imports("preview.ts")
        self.assertTrue(main, "main.ts imports no ./styles/*.css (pattern out of date?)")
        missing = [f for f in main if f not in preview]
        self.assertEqual(missing, [], f"preview.ts must also import: {missing}")

    def test_notch_css_sits_right_after_style_css_in_both(self):
        for entry in ("main.ts", "preview.ts"):
            files = style_imports(entry)
            self.assertEqual(files[:3], ["style.css", "notch.css", "apple.css"], f"{entry}: order must be style, notch, apple")

    def test_every_imported_stylesheet_exists(self):
        for entry in ("main.ts", "preview.ts"):
            for f in style_imports(entry):
                self.assertTrue((ISLAND / "styles" / f).is_file(), f"{entry} imports missing styles/{f}")


if __name__ == "__main__":
    unittest.main()
