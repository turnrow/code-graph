#!/usr/bin/env python3
"""Structure-only extractor for Python repos, using Python's own ast module.

Writes the same JSON shape as extract-ts.mjs: nodes (one per file, with its public
top-level names), edges (imports the parser actually found), each node's git blob
hash and the test files that import it directly. It never writes meaning.

Usage: python3 extract-py.py <repoRoot> <outFile> --seeds a,b [--exclude regex]
                             [--tests regex] [--roots a,b]

--roots: folders absolute imports are resolved against (default: the repo root and
src/ if it exists). Imports that resolve to no tracked file are external packages
(the standard library or installed ones) unless they name a package that exists in
the repo, or are relative; those are reported as unresolved.

Edge types: "import", "type_import" (under `if TYPE_CHECKING:`), and
"dynamic_import" (an import inside a function, or importlib.import_module /
__import__ with a literal name). A non-literal dynamic import is listed in
diagnostics, never guessed.
"""
import ast
import json
import os
import re
import subprocess
import sys
from pathlib import PurePosixPath


def usage():
    print("Usage: python3 extract-py.py <repoRoot> <outFile> --seeds a,b [--exclude regex] [--tests regex] [--roots a,b]", file=sys.stderr)
    sys.exit(2)


args = sys.argv[1:]
if len(args) < 2:
    usage()
repo = os.path.realpath(args[0])
out = os.path.realpath(args[1])


def flag(name):
    return args[args.index(name) + 1] if name in args and args.index(name) + 1 < len(args) else None


seeds = [s for s in (flag("--seeds") or "").split(",") if s]
exclude = re.compile(flag("--exclude")) if flag("--exclude") else None
tests_re = re.compile(flag("--tests")) if flag("--tests") else None
if out.startswith(repo + os.sep):
    raise SystemExit("outFile must be OUTSIDE the graphed repo")


def git(*a):
    return subprocess.run(["git", "-C", repo, *a], check=True, capture_output=True, text=True).stdout


# -z: raw paths; without it git quotes non-ASCII names and those files drop out.
tracked = [f for f in git("ls-files", "-z").split("\0") if f]
tracked_set = set(tracked)


def in_seed(f):
    return not seeds or any(f == s or f.startswith(s.rstrip("/") + "/") for s in seeds)


SRC = re.compile(r"\.py$")
files = [f for f in tracked if SRC.search(f) and in_seed(f) and not (exclude and exclude.search(f))]
file_set = set(files)

blob = {}
for line in git("ls-files", "-s", "-z").split("\0"):
    if line:
        meta, name = line.split("\t", 1)
        blob[name] = meta.split(" ")[1]

roots_flag = flag("--roots")
roots = [r.strip("/") for r in roots_flag.split(",")] if roots_flag else ["", *(["src"] if os.path.isdir(os.path.join(repo, "src")) else [])]
roots = ["" if r in (".", "") else r for r in roots]
# Top-level package and module names that exist in the repo, so a missing submodule
# of one of them is reported as unresolved rather than taken for an external package.
local_tops = set()
for f in tracked:
    if not f.endswith(".py"):
        continue
    for r in roots:
        prefix = r + "/" if r else ""
        if f.startswith(prefix):
            first = f[len(prefix):].split("/")[0]
            local_tops.add(first[:-3] if first.endswith(".py") else first)


def module_file(dotted, base_dirs):
    """The tracked file for a dotted module name under any of base_dirs, or None."""
    parts = [p for p in dotted.split(".") if p]
    for base in base_dirs:
        stem = "/".join(([base] if base else []) + parts)
        for cand in ([f"{stem}.py", f"{stem}/__init__.py"] if parts else [f"{base}/__init__.py" if base else "__init__.py"]):
            if cand in tracked_set:
                return cand
    return None


def package_dir(f):
    return str(PurePosixPath(f).parent) if "/" in f else ""


def relative_base(f, level):
    d = package_dir(f)
    for _ in range(level - 1):
        if not d:
            return None
        d = package_dir(d) if "/" in d else ""
    return d


nodes, edges, unresolved, dynamic, external, out_of_scope, parse_errors = [], [], [], [], {}, {}, []


def resolve(f, module, level):
    """('internal', file) | ('external', name) | ('unresolved', None) for an import."""
    if level:
        base = relative_base(f, level)
        if base is None:
            return ("unresolved", None)
        hit = module_file(module or "", [base])
        return ("internal", hit) if hit else ("unresolved", None)
    hit = module_file(module, roots)
    if hit:
        return ("internal", hit)
    return ("unresolved", None) if module.split(".")[0] in local_tops else ("external", module.split(".")[0])


class Imports(ast.NodeVisitor):
    """Collects (spec, level, names, type, line) for every import in a module."""

    def __init__(self):
        self.found, self.dynamic = [], []
        self.depth = 0  # inside a function body
        self.type_only = 0  # inside `if TYPE_CHECKING:`

    def _kind(self):
        return "type_import" if self.type_only else "dynamic_import" if self.depth else "import"

    def visit_FunctionDef(self, n):
        self.depth += 1
        self.generic_visit(n)
        self.depth -= 1

    visit_AsyncFunctionDef = visit_FunctionDef
    visit_Lambda = visit_FunctionDef

    def visit_If(self, n):
        t = n.test
        is_tc = (isinstance(t, ast.Name) and t.id == "TYPE_CHECKING") or (isinstance(t, ast.Attribute) and t.attr == "TYPE_CHECKING")
        if is_tc:
            self.type_only += 1
            for s in n.body:
                self.visit(s)
            self.type_only -= 1
            for s in n.orelse:
                self.visit(s)
        else:
            self.generic_visit(n)

    def visit_Import(self, n):
        for a in n.names:
            self.found.append((a.name, 0, ["*"], self._kind(), n.lineno))

    def visit_ImportFrom(self, n):
        self.found.append((n.module or "", n.level, [a.name for a in n.names], self._kind(), n.lineno))

    def visit_Call(self, n):
        fn = n.func
        name = fn.attr if isinstance(fn, ast.Attribute) else fn.id if isinstance(fn, ast.Name) else None
        is_importlib = name == "import_module" and (not isinstance(fn, ast.Attribute) or (isinstance(fn.value, ast.Name) and fn.value.id == "importlib"))
        if (is_importlib or name == "__import__") and n.args:
            a = n.args[0]
            if isinstance(a, ast.Constant) and isinstance(a.value, str):
                level = len(a.value) - len(a.value.lstrip("."))
                self.found.append((a.value.lstrip("."), level, [], "dynamic_import", n.lineno))
            else:
                self.dynamic.append((n.lineno, ast.unparse(a)[:120]))
        self.generic_visit(n)


def parse(f):
    with open(os.path.join(repo, f), encoding="utf-8") as fh:
        text = fh.read()
    try:
        return text, ast.parse(text, filename=f)
    except SyntaxError as e:
        parse_errors.append({"file": f, "line": e.lineno, "error": e.msg})
        return text, None


def edges_for(f, tree):
    """Resolved (target, type, names, line) for one file; records diagnostics."""
    v = Imports()
    v.visit(tree)
    for line, expr in v.dynamic:
        dynamic.append({"from": f, "line": line, "expr": expr})
    out_edges = []
    for module, level, names, kind, line in v.found:
        spec = "." * level + module
        # `from pkg import sub`: a name that is itself a module is an edge to that module.
        rest = []
        for nm in names:
            if nm == "*":
                rest.append(nm)
                continue
            r = resolve(f, f"{module}.{nm}" if module else nm, level)
            if r[0] == "internal":
                out_edges.append((r[1], kind, [nm], line))
            else:
                rest.append(nm)
        if rest or not names:
            r = resolve(f, module, level)
            if r[0] == "external":
                external[r[1]] = external.get(r[1], 0) + 1
            elif r[0] == "unresolved":
                unresolved.append({"from": f, "spec": spec, "line": line})
            else:
                out_edges.append((r[1], kind, rest, line))
    return out_edges


def exports_of(tree):
    """Public top-level names, or exactly __all__ when it is a literal list."""
    out, all_names, all_line = [], None, None
    for st in tree.body:
        if isinstance(st, (ast.Assign, ast.AnnAssign)):
            targets = st.targets if isinstance(st, ast.Assign) else [st.target]
            if any(isinstance(t, ast.Name) and t.id == "__all__" for t in targets) and isinstance(st.value, (ast.List, ast.Tuple)):
                all_names = [e.value for e in st.value.elts if isinstance(e, ast.Constant) and isinstance(e.value, str)]
                all_line = st.lineno
    for st in tree.body:
        if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
            out.append({"name": st.name, "kind": "function", "line": st.lineno})
        elif isinstance(st, ast.ClassDef):
            out.append({"name": st.name, "kind": "class", "line": st.lineno})
        elif isinstance(st, (ast.Assign, ast.AnnAssign)):
            for t in (st.targets if isinstance(st, ast.Assign) else [st.target]):
                if isinstance(t, ast.Name) and t.id != "__all__":
                    out.append({"name": t.id, "kind": "const", "line": st.lineno})
    if all_names is not None:
        # Names listed in __all__ but defined elsewhere are re-exports, as in a package's __init__.py.
        defined = {e["name"] for e in out}
        return [e for e in out if e["name"] in all_names] + [
            {"name": nm, "kind": "re-export", "line": all_line} for nm in all_names if nm not in defined]
    return [e for e in out if not e["name"].startswith("_")]


for f in files:
    text, tree = parse(f)
    exports = []
    if tree is not None:
        exports = exports_of(tree)
        for target, kind, names, line in edges_for(f, tree):
            if target not in file_set:
                out_of_scope.setdefault(target, []).append(f)
            else:
                edges.append({"source": f, "target": target, "type": kind, "names": names, "line": line})
    nodes.append({"id": f, "source_file": f, "loc": len(text.split("\n")), "hash": blob.get(f), "directives": [], "exports": exports})

test_file_count = 0
if tests_re:
    covered = {}
    test_files = [f for f in tracked if SRC.search(f) and tests_re.search(f)]
    test_file_count = len(test_files)
    saved = (list(unresolved), list(dynamic), dict(external), dict(out_of_scope))
    for t in test_files:
        text, tree = parse(t)
        if tree is None:
            continue
        for target, *_ in edges_for(t, tree):
            if target in file_set:
                covered.setdefault(target, set()).add(t)
    # Diagnostics describe the graphed files only, as in extract-ts.
    unresolved[:], dynamic[:] = saved[0], saved[1]
    external.clear(); external.update(saved[2])
    out_of_scope.clear(); out_of_scope.update(saved[3])
    for n in nodes:
        n["tests"] = sorted(covered.get(n["id"], []))

head = git("rev-parse", "HEAD").strip()
try:
    repo_url = git("remote", "get-url", "origin").strip()
    repo_url = re.sub(r"\.git$", "", re.sub(r"^(https?://)[^@/]+@", r"\1", re.sub(r"^git@([^:]+):", r"https://\1/", repo_url)))
except subprocess.CalledProcessError:
    repo_url = None

result = {
    "meta": {"extractor": f"python {sys.version.split()[0]}", "repo": os.path.basename(repo), "repo_url": repo_url,
             "repo_prefix": git("rev-parse", "--show-prefix").strip(), "commit": head, "seeds": seeds,
             "exclude": exclude.pattern if exclude else None, "tests": tests_re.pattern if tests_re else None,
             "granularity": "file", "roots": roots},
    "nodes": nodes, "edges": edges,
    "diagnostics": {"external_packages": external, "unresolved": unresolved, "dynamic_unresolvable": dynamic,
                    "out_of_scope_targets": out_of_scope, "parse_errors": parse_errors},
}
with open(out, "w", encoding="utf-8") as fh:
    json.dump(result, fh, indent=1, ensure_ascii=False)
summary = {"nodes": len(nodes), "edges": len(edges), "exported_symbols": sum(len(n["exports"]) for n in nodes),
           "external_packages": len(external), "unresolved": len(unresolved), "dynamic_unresolvable": len(dynamic),
           "out_of_scope_targets": len(out_of_scope), "parse_errors": len(parse_errors)}
if tests_re:
    summary.update(test_files=test_file_count, nodes_with_direct_tests=sum(1 for n in nodes if n.get("tests")))
print(json.dumps(summary, indent=1))
