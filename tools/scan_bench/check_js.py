# -*- coding: utf-8 -*-
import re, pathlib, subprocess, sys
html = pathlib.Path(r"C:\Users\Parents Serri\Desktop\TCG_Analyzer\nouvelle version\TCG_Quant_V12\mobile_store\www\index.html").read_text(encoding='utf-8')
scripts = re.findall(r'<script(?![^>]*src=)[^>]*>(.*?)</script>', html, re.S)
print('scripts:', len(scripts))
bad = 0
for i, s in enumerate(scripts):
    f = pathlib.Path(rf"C:\Users\Parents Serri\Desktop\TCG_Analyzer\audit_mobile\_chk_{i}.js")
    f.write_text(s, encoding='utf-8')
    r = subprocess.run(['node', '--check', str(f)], capture_output=True, text=True)
    if r.returncode != 0:
        bad += 1
        print(f'--- script {i} SYNTAX ERROR ---')
        print(r.stderr[:2000])
print('bad:', bad)
