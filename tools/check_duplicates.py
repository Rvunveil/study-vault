"""Reusable duplicate-content & AI-injection QA checker for Study Vault journals.

Distinguishes original Markdown academic blocks from AI-generated enhancements
(.pink-memory-hook, .ai-added-math, .inline-aid-panel, .ai-visual-card) and flags:
  1. Duplicate formula memory hooks (by data-formula-hook or normalized hook text)
  2. Redundant .ai-added-math duplicating an original formula in the same subsection
  3. Duplicate inline study-aid panel IDs / quiz IDs / formula-unit IDs
  4. Duplicate or near-duplicate AI explanations / memory-hook drawers
  5. Suspicious repeated original text blocks (informational warning only; never auto-deleted)
  6. Duplicate entries in embedded window.JOURNAL_LEARNING_DATA (if present)

Usage:
  python tools/check_duplicates.py path/to/journal.html [--json] [--strict]
"""
import argparse
import difflib
import json
import pathlib
import re
import sys
from collections import Counter, defaultdict

from bs4 import BeautifulSoup

sys.stdout.reconfigure(encoding="utf-8")


def norm_text(s: str) -> str:
    s = re.sub(r"Understand\s*&\s*Practise\s*\(Route\s*A\)", "", s, flags=re.I)
    s = re.sub(r"🧠\s*MEMORY TRICK\s*·?", "", s)
    s = re.sub(r"AI STUDY AID\s*—\s*(NOT IN ORIGINAL NOTES|COMPLETE FORMULA UNIT \(ROUTE A \+ PRACTISE\))", "", s)
    return re.sub(r"\s+", " ", s).strip().lower()


def norm_latex(s: str) -> str:
    s = s.replace("\\quad", ";").replace("\\qquad", ";")
    s = re.sub(r"\$\$|\\boxed\{|\\text\{|\\left|\\right|\s+", "", s)
    s = s.replace("\\times", "*").replace("\\cdot", "*").replace("}", "")
    return s.strip().lower()


def is_ai_node(el) -> bool:
    cls = el.get("class") or []
    return any(c in cls for c in ("pink-memory-hook", "inline-aid-panel", "inline-study-bar", "ai-added-math", "ai-visual-card"))


def latex_equiv(ai_norm: str, orig_norm: str) -> bool:
    if not ai_norm or not orig_norm or "=" not in orig_norm:
        return False
    ai_clauses = [c.strip(",") for c in ai_norm.split(";") if "=" in c] or [ai_norm]
    abbr = lambda x: (
        x.replace("initialinvestment", "investment")
        .replace("annualreturnoninvestment(roi)", "roi")
        .replace("annualroi", "roi")
        .replace("maximumot", "maxot")
        .replace("outputperworker", "output/worker")
        .replace("numberofworkers", "workers")
        .replace("openinginventory+production-demand", "bi+rp+ot-d")
        .replace("endinginventory", "ei")
        .replace("capacitycushion", "cushion")
        .replace("sellingprice-cost", "p-c")
        .replace("cost-salvagevalue", "c-s")
        .replace("probability", "p_i")
        .replace("annualpayoff_i", "payoff")
        .replace("cumulativecrashcost", "crashcost")
        .replace("(duration*indirectcost/wk)", "indirectcost")
        .replace("salesrevenue+salvagerevenue-productioncost", "min(d,q)p+max(q-d,0)s-qc")
        .replace("largestefofpredecessors", "max(ef_predecessors)")
        .replace("smallestlsofsuccessors", "min(ls_successors)")
        .replace("duration", "t")
        .replace("weeks/yr", "50")
        .replace("d(p+l)+zsigma_{p+l", "d(p+l)+ss")
        .replace("d(p+l)+z\\sigma_{p+l", "d(p+l)+ss")
    )
    o2 = abbr(orig_norm)
    for cl in ai_clauses:
        a2 = abbr(cl)
        if a2 == o2:
            return True
        if len(o2) >= 7 and (o2 in a2 or a2 in o2):
            return True
        if difflib.SequenceMatcher(None, a2, o2).ratio() >= 0.78:
            return True
    return False


def audit_file(path: pathlib.Path) -> dict:
    raw = path.read_text("utf-8", "ignore")
    soup = BeautifulSoup(raw, "html.parser")
    main = soup.find("main") or soup.body

    chapters = main.select(".chapter-block, .chapter-section")
    if not chapters:
        chapters = [main]

    dup_hooks = []
    exact_hook_dups = 0
    near_hook_dups = 0
    redundant_ai_math = []
    dup_panels = []
    dup_ids = []
    warn_orig_repeats = []
    misplaced_hooks = []

    seen_ids = Counter(el.get("id") for el in main.select("[id]") if el.get("id"))
    for eid, cnt in seen_ids.items():
        if cnt > 1:
            dup_ids.append({"id": eid, "count": cnt})

    total_hooks = 0
    total_ai_math = 0
    total_panels = len(main.select(".inline-aid-panel"))

    for ch in chapters:
        cid = ch.get("id") or ch.get("data-q") or "main"
        body = ch.select_one(".chapter-body") or ch
        kids = list(body.find_all(recursive=False))

        # 1. Pink memory hooks per chapter
        hooks_by_fid = defaultdict(list)
        hook_norm_texts = []
        for idx, h in enumerate(ch.select(".pink-memory-hook")):
            total_hooks += 1
            fid = h.get("data-formula-hook") or ""
            txt_el = h.select_one(".pink-hook-text") or h
            nt = norm_text(txt_el.get_text(" ", strip=True))
            has_route_a = bool(h.select_one("[data-toggle-panel]"))
            hooks_by_fid[fid].append({"idx": idx, "routeA": has_route_a, "text": nt[:120]})
            hook_norm_texts.append((idx, fid, nt))

            # Check placement: flag if immediately followed (next 1-2 nodes) by an original math block for no reason
            if h.parent == body:
                pos = kids.index(h)
                prev_el = kids[pos - 1] if pos > 0 else None
                if prev_el and "ai-added-math" in (prev_el.get("class") or []):
                    # Check if original math block sits right after panel
                    for nxt in kids[pos + 1 : pos + 6]:
                        if "math-block" in (nxt.get("class") or []) and "ai-added-math" not in (nxt.get("class") or []):
                            misplaced_hooks.append({"chapter": cid, "fid": fid, "origId": nxt.get("id")})
                            break

        for fid, occs in hooks_by_fid.items():
            if len(occs) > 1 or not fid:
                dup_hooks.append({"chapter": cid, "fid": fid, "count": len(occs), "occurrences": occs})
                exact_hook_dups += max(0, len(occs) - 1)

        # Pairwise near-duplicate hook check across different fids in same chapter
        for i in range(len(hook_norm_texts)):
            for j in range(i + 1, len(hook_norm_texts)):
                idx1, f1, t1 = hook_norm_texts[i]
                idx2, f2, t2 = hook_norm_texts[j]
                if f1 != f2 and difflib.SequenceMatcher(None, t1, t2).ratio() >= 0.85:
                    near_hook_dups += 1
                    dup_hooks.append({"chapter": cid, "fid": f"{f1}~{f2}", "count": 2, "near": True})

        # 2. Check .ai-added-math against original .math-block in the same subsection
        for m in ch.select(".ai-added-math"):
            total_ai_math += 1
            if m.parent != body:
                continue
            pos = kids.index(m)
            am = norm_latex(m.get_text(" ", strip=True))
            # Scan backwards to heading and forwards until next h2 (or next h3 if we already crossed an h3)
            lo = pos
            while lo > 0 and kids[lo - 1].name not in ("h2", "h3"):
                lo -= 1
            hi = pos + 1
            while hi < len(kids) and kids[hi].name != "h2" and (hi - pos) < 30:
                hi += 1
            matched_orig = []
            for k in range(lo, hi):
                el = kids[k]
                if k == pos:
                    continue
                cls = el.get("class") or []
                if "math-block" in cls and "ai-added-math" not in cls:
                    om = norm_latex(el.get_text(" ", strip=True))
                    if latex_equiv(am, om):
                        matched_orig.append(el.get("id") or f"pos:{k}")
            if matched_orig:
                redundant_ai_math.append({
                    "chapter": cid,
                    "pos": pos,
                    "aiLatex": re.sub(r"\s+", " ", m.get_text(" ", strip=True))[:90],
                    "origMatches": matched_orig,
                })

        # 3. Panel duplication
        fids_pan = Counter(p.get("data-formula-id") for p in ch.select(".inline-aid-panel[data-formula-id]") if p.get("data-formula-id"))
        qids_pan = Counter(p.get("data-quiz-id") for p in ch.select(".inline-aid-panel[data-quiz-id]") if p.get("data-quiz-id"))
        for k, v in fids_pan.items():
            if v > 1:
                dup_panels.append({"chapter": cid, "type": "formula-unit", "key": k, "count": v})
        for k, v in qids_pan.items():
            if v > 1:
                dup_panels.append({"chapter": cid, "type": "quiz", "key": k, "count": v})

        # 4. Informational check: consecutive identical non-AI paragraphs (>45 chars)
        prev_p = ""
        for p in ch.select("p:not(.ai-note)"):
            if p.find_parent(class_="inline-aid-panel") or p.find_parent(class_="pink-memory-hook"):
                continue
            nt = re.sub(r"\s+", " ", p.get_text(" ", strip=True))
            if len(nt) > 45 and nt == prev_p:
                warn_orig_repeats.append({"chapter": cid, "id": p.get("id"), "text": nt[:90]})
            prev_p = nt

    # 5. Embedded JOURNAL_LEARNING_DATA checks
    data_dups = []
    for m in re.finditer(r"window\.JOURNAL_LEARNING_DATA\s*=\s*(\{.*?\})\s*;?\s*</script>", raw, re.S):
        try:
            d = json.loads(m.group(1))
            f_ids = [k for k, v in Counter(f.get("id") for f in d.get("formulas", [])).items() if v > 1]
            f_hooks = [k for k, v in Counter(norm_text(f.get("hook", "")) for f in d.get("formulas", [])).items() if v > 1 and k]
            if f_ids or f_hooks:
                data_dups.append({"dupFormulaIds": f_ids, "dupFormulaHooks": f_hooks})
        except Exception as e:
            data_dups.append({"parseError": str(e)})

    ai_dup_total = exact_hook_dups + near_hook_dups + len(redundant_ai_math) + len(dup_panels) + len(dup_ids)
    return {
        "file": str(path),
        "totals": {
            "chapters": len(chapters),
            "pinkMemoryHooks": total_hooks,
            "aiAddedMath": total_ai_math,
            "inlineAidPanels": total_panels,
        },
        "summary": {
            "totalAiDuplicates": ai_dup_total,
            "exactMemoryHookDuplicates": exact_hook_dups,
            "nearMemoryHookDuplicates": near_hook_dups,
            "redundantAiMathBlocks": len(redundant_ai_math),
            "misplacedHooksBeforeOrigFormula": len(misplaced_hooks),
            "duplicatePanels": len(dup_panels),
            "duplicateIds": len(dup_ids),
            "consecutiveOrigParagraphWarnings": len(warn_orig_repeats),
            "learningDataDuplicates": len(data_dups),
        },
        "details": {
            "duplicateHooks": dup_hooks,
            "redundantAiMath": redundant_ai_math,
            "misplacedHooks": misplaced_hooks,
            "duplicatePanels": dup_panels,
            "duplicateIds": dup_ids,
            "consecutiveOrigParagraphWarnings": warn_orig_repeats,
            "learningDataDuplicates": data_dups,
        },
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--strict", action="store_true", help="Exit 1 if any AI duplicates remain")
    args = ap.parse_args()

    failed = False
    for f in args.files:
        res = audit_file(pathlib.Path(f))
        if args.json:
            print(json.dumps(res, indent=2, ensure_ascii=False))
        else:
            s = res["summary"]
            t = res["totals"]
            print(f"=== AUDIT: {res['file']} ===")
            print(f"Totals: chapters={t['chapters']}, pinkHooks={t['pinkMemoryHooks']}, aiMath={t['aiAddedMath']}, panels={t['inlineAidPanels']}")
            print("Summary:", json.dumps(s, ensure_ascii=False))
            if res["details"]["duplicateHooks"]:
                print(f"Duplicate hooks ({len(res['details']['duplicateHooks'])} groups):")
                for g in res["details"]["duplicateHooks"]:
                    print(f"  - {g['chapter']} {g['fid']}: {g['count']}x")
            if res["details"]["redundantAiMath"]:
                print(f"Redundant ai-added-math ({len(res['details']['redundantAiMath'])}):")
                for r in res["details"]["redundantAiMath"]:
                    print(f"  - {r['chapter']} pos={r['pos']} matches {r['origMatches']}: {r['aiLatex']}")
        if args.strict and res["summary"]["totalAiDuplicates"] > 0:
            failed = True
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
