"""Compare two schema inventories (CSV from tools/schema-inventory.sql).

Usage: python3 tools/schema-compare.py repo.csv live.csv

Prints what only the live project has, what only the repo has, and what both
have but defined differently. Exits 1 if anything differs.
"""
import csv
import re
import sys


def normalize(sql):
    # Comments and layout differ between a file and what was pasted into the
    # SQL editor; neither changes what the function does. A "--" inside a
    # quoted string is rare enough in these files to accept the risk.
    sql = re.sub(r'--[^\n]*', '', sql)
    sql = ' '.join(sql.split())
    # Spaces next to punctuation are layout too.
    return re.sub(r'\s*([(),;=*+|<>])\s*', r'\1', sql)


def load(path):
    with open(path, newline='', encoding='utf-8-sig') as f:
        rows = {}
        for r in csv.DictReader(f):
            key = (r['kind'], r['name'])
            # Functions can be overloaded; keep every definition under one name.
            rows.setdefault(key, set()).add(normalize(r['definition'] or ''))
        return rows


def main(repo_path, live_path):
    repo, live = load(repo_path), load(live_path)
    only_live = sorted(set(live) - set(repo))
    only_repo = sorted(set(repo) - set(live))
    changed = sorted(k for k in set(repo) & set(live) if repo[k] != live[k])
    for title, keys in (('Only on the live project', only_live),
                        ('Only in the repo', only_repo),
                        ('In both, defined differently', changed)):
        print(f'{title}: {len(keys)}')
        for kind, name in keys:
            print(f'  {kind:8} {name}')
    return 1 if (only_live or only_repo or changed) else 0


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1], sys.argv[2]))
