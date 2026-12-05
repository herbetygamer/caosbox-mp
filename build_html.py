#!/usr/bin/env python3
"""Gera o index.html do jogo com o módulo multiplayer injetado.
uso: python3 build_html.py ORIGINAL.html SAIDA.html [wss://servidor-padrao]"""
import sys
src, out = sys.argv[1], sys.argv[2]
default = sys.argv[3] if len(sys.argv) > 3 else ''
s = open(src, encoding='utf8').read()
marker = 'requestAnimationFrame(animate);'
i = s.rfind(marker)
assert i > 0, 'marcador nao encontrado'
i += len(marker)
mod = open('client/mp_module.js', encoding='utf8').read()
if default:
    mod = mod.replace("'__DEFAULT_SERVER__'", repr(default))
s = s[:i] + '\n\n/* ===== CaosBox Multiplayer v3 (injected) ===== */\n' + mod + '\n' + s[i:]
open(out, 'w', encoding='utf8').write(s)
print('ok', out, len(s), 'servidor padrao:', default or '(nenhum)')
