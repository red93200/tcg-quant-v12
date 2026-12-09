"""Démarrage sans modification automatique des fichiers source."""
import sys
from pathlib import Path

sys.dont_write_bytecode = True

ROOT=Path(__file__).parent
MODULES=['tcg_store.py','tcg_directory.py','tcg_quant.py','tcg_validation.py',
         'tcg_warehouse.py','tcg_bridge.py','tcg_server.py']

def check():
    required=MODULES+['tcg_ui.html']
    for file in required:
        p=ROOT/file
        if not p.is_file():
            raise FileNotFoundError(f'Fichier obligatoire absent : {file}')
        if p.suffix=='.py':
            compile(p.read_text('utf-8'), str(p), 'exec')
    html=(ROOT/'tcg_ui.html').read_text('utf-8')
    if 'function navigate' not in html or "$('marketRun').onclick" not in html:
        raise RuntimeError('Interface incomplète : navigation et analyse indispensables.')
    from tcg_server import build_html_ui
    if len(build_html_ui('diagnostic',True)) < 100000:
        raise RuntimeError('Interface HTML anormalement courte.')
    print('Modules et interface validés. Aucun fichier de données modifié.')

if __name__ == '__main__':
    check()
    from tcg_server import main
    main()
