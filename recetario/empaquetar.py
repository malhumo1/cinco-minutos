#!/usr/bin/env python3
"""Genera la carpeta INSTALAR/ con los 3 archivos que hay que pegar en Apps Script.
Uso:  python3 empaquetar.py     (ejecútalo siempre que cambies algún .gs o el Index.html)"""
import pathlib, shutil

RAIZ = pathlib.Path(__file__).parent
ORDEN = ['Config.gs', 'Logica.gs', 'Gemini.gs', 'Datos.gs', 'Procesador.gs', 'Web.gs', 'Setup.gs']
SALIDA = RAIZ / 'INSTALAR'
SALIDA.mkdir(exist_ok=True)

partes = []
for nombre in ORDEN:
    partes.append('// ' + '=' * 70 + '\n// ' + nombre + '\n// ' + '=' * 70 + '\n' + (RAIZ / nombre).read_text(encoding='utf-8').rstrip() + '\n')
(SALIDA / '2-Codigo.gs').write_text('\n'.join(partes), encoding='utf-8')
shutil.copyfile(RAIZ / 'appsscript.json', SALIDA / '1-appsscript.json')
shutil.copyfile(RAIZ / 'Index.html', SALIDA / '3-Index.html')
for f in sorted(SALIDA.iterdir()):
    print(f'{f.name:20} {f.stat().st_size/1024:6.1f} KB')
