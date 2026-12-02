"""Builds Executive_Costing_Journal.html from the committed baseline plus Book Engine v2.

Usage:  python tools/book-engine/build.py
The baseline is read from git (BASE_REV), so the build is repeatable and never patches its own output.
"""
import pathlib
import subprocess

BASE_REV = "b5fc02d"
REL = "subjects/cost-management/Executive_Costing_Journal.html"
HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent


def once(text, old, new, label):
    count = text.count(old)
    if count != 1:
        raise SystemExit(f"{label}: expected exactly one match, found {count}")
    return text.replace(old, new)


def main():
    src = subprocess.run(["git", "-C", str(ROOT), "show", f"{BASE_REV}:{REL}"],
                         check=True, capture_output=True).stdout.decode("utf-8")
    crlf = "\r\n" in src
    src = src.replace("\r\n", "\n")

    start_mark = "  // ==================== BOOK MODE CONTENT-AWARE PAGINATION ENGINE ===================="
    start = src.index(start_mark)
    end = src.index("</script>", start)
    engine = (HERE / "book-engine.js").read_text(encoding="utf-8")
    src = src[:start] + engine + src[end:]

    css = (HERE / "book-engine.css").read_text(encoding="utf-8")
    src = once(src, '<style id="bookProofDynamicPageRule">',
               f'<style id="bookEngineV2Css">\n{css}</style>\n<style id="bookProofDynamicPageRule">', "css")

    # Shared "paper colour" preference, added to the existing settings core and panel.
    src = once(src, "    theme: 'day', // day | evening\n",
               "    theme: 'day', // day | evening\n    paperTone: 'ivory', // ivory | white | sepia | sage (Book Mode)\n", "default")
    src = once(src, "    root.setAttribute('data-sv-book-foots', prefs.showBookFooters ? 'show' : 'hide');\n",
               "    root.setAttribute('data-sv-book-foots', prefs.showBookFooters ? 'show' : 'hide');\n"
               "    root.setAttribute('data-sv-paper', prefs.paperTone || 'ivory');\n", "attr")

    src = once(src, "      pageAnim: p.pageAnim === 'slide' ? 'slide' : '3d',\n",
               "      pageAnim: p.pageAnim === 'slide' ? 'slide' : '3d',\n"
               "      paperTone: ['white', 'sepia', 'sage'].includes(p.paperTone) ? p.paperTone : 'ivory',\n", "sanitize")
    src = once(src, "              ${segRow('pageAnim', 'Page Turn Animation', [['3d', '3D Book Turn'], ['slide', 'Quick Slide']], '')}\n",
               "              ${segRow('pageAnim', 'Page Turn Animation', [['3d', '3D Book Turn'], ['slide', 'Quick Slide']], '')}\n"
               "              ${segRow('paperTone', 'Book Paper Colour', [['ivory', 'Ivory'], ['white', 'White'], ['sepia', 'Sepia'], ['sage', 'Sage']], '', true)}\n", "ui")

    if crlf:
        src = src.replace("\n", "\r\n")
    out = ROOT / REL
    out.write_bytes(src.encode("utf-8"))
    print("built", out, len(src))


if __name__ == "__main__":
    main()
