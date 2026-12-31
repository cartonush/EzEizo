"""Offline checks only: no requests, no production data."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit, unquote
from collections import Counter
ROOT=Path(__file__).resolve().parents[1]
class Page(HTMLParser):
    def __init__(self):
        super().__init__(); self.ids=[]; self.assets=[]
    def handle_starttag(self, tag, attrs):
        a=dict(attrs)
        if a.get('id'): self.ids.append(a['id'])
        if tag=='script' and a.get('src'): self.assets.append(a['src'])
        if tag=='link' and a.get('rel')=='stylesheet': self.assets.append(a.get('href',''))
        if tag=='img' and a.get('src'): self.assets.append(a['src'])
failures=[]; pages=list(ROOT.rglob('*.html'))
for path in pages:
    if '.git' in path.parts: continue
    parser=Page(); parser.feed(path.read_text())
    duplicates=[k for k,v in Counter(parser.ids).items() if v>1]
    if duplicates: failures.append((path.relative_to(ROOT),'duplicate IDs',duplicates))
    for asset in parser.assets:
        url=urlsplit(asset)
        if url.scheme or url.netloc or not url.path: continue
        ref=(path.parent/unquote(url.path)).resolve()
        if not ref.exists(): failures.append((path.relative_to(ROOT),'missing asset',asset))
    if path.name=='index.html' and path.parent.name=='Metis':
        for key in ('audit-date','audit-title','audit-export','audit-rows','audit-status','audit-action-heading','audit-record-heading','audit-fields-heading','squadron-detail','squadron-detail-close'):
            if key not in parser.ids: failures.append((path.relative_to(ROOT),'missing journal element',key))
print(f'Checked {len(pages)} HTML files; {len(failures)} findings')
for f in failures: print(*f)
raise SystemExit(bool(failures))
