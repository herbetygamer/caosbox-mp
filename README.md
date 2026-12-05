# CaosBox FPS — Multiplayer online

Jogo sandbox 3D (Three.js) com **multiplayer de verdade pela internet**: você vê os
outros jogadores, atira, chuta, joga bombas, elimina e renasce. Caixas, barris e bombas
que você cria aparecem para todo mundo.

## Como jogar (versão curta)

1. **Servidor:** clique no botão abaixo e depois em **Apply** (é de graça, entre com a conta do GitHub):

   [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/herbetygamer/caosbox-mp)

2. **Celular:** baixe e instale o APK em **Releases** (`CaosBox_FPS_v3-multiplayer.apk`).
   Se tiver uma versão antiga do CaosBox instalada, desinstale antes.
3. Abra o jogo. Ele **conecta sozinho** no servidor. O botão **MP** (embaixo dos botões
   do canto superior direito) mostra quantos estão online.
4. **No PC / navegador:** abra **https://herbetygamer.github.io/caosbox-mp/** — funciona junto com quem está no celular.

> ⏳ O plano grátis do Render "dorme" quando ninguém joga. A primeira conexão do dia
> pode demorar ~1 minuto — o jogo fica tentando sozinho até conectar.

Se o Render der um endereço diferente de `caosbox-fps-mp-pb.onrender.com`, toque em
**MP**, coloque no campo *Servidor* o endereço que o Render mostrou (ex.:
`wss://meu-servidor.onrender.com`) e toque em **Conectar**. Todos precisam usar o
mesmo servidor.

## O que tem no multiplayer

- Os outros jogadores aparecem com **o mesmo corpo/skin que você**, com nome em cima
- **Animações completas** dos outros: andar, correr, agachar, deslizar, pular, soco, marretada, chute, mirar/atirar (com clarão), arremessar bomba e segurar objeto (com o feixe)
- Ferramenta que cada um está segurando aparece na mão (marreta, pistola, bomba, criador)
- PvP: pistola (32 de dano), soco (20), marreta (60), chute (30), explosões (até 80) — tiros não atravessam paredes
- Vida 100, tela "VOCÊ MORREU", renasce em 3 s
- Placar abates/mortes e kill feed
- Props e bombas criados por você aparecem para os outros (inclusive pra quem entrar depois)
- Reconexão automática se a internet cair

## Arquivos

| Arquivo | O que é |
|---|---|
| `server.js` | Servidor relay WebSocket, Node puro, zero dependências |
| `render.yaml` | Configuração para o Render (botão acima) |
| `client/mp_module.js` | Código do multiplayer injetado no jogo |
| `docs/index.html` | Jogo completo para navegador (GitHub Pages) |
| `apk/CaosBox_FPS_v3-multiplayer.apk` | APK Android pronto |
| `game/original.html` / `game/base.apk` | Jogo original (base para reconstruir) |
| `build_html.py` / `build_apk.sh` | Scripts para gerar o HTML/APK com outro servidor padrão |

## Jogar na mesma Wi-Fi (sem internet)

```bash
node server.js          # no PC
```
No jogo: MP → Servidor `ws://IP_DO_PC:8080` → Conectar.

## Mudanças da v3.1

- Boneco duro substituído pelo corpo articulado do jogo, com todas as animações
- Ferramentas visíveis na mão dos outros jogadores
- Soco e marreta agora também acertam outros jogadores
- Servidor repassa os dados de animação (o jogo também funciona com o servidor antigo, só com menos detalhes)

## Mudanças da v3 (em relação à v2)

- **Corrigido:** PvP nunca acertava ninguém (`player.alive` não existia no jogo original)
- **Corrigido:** chute mandava dano para `undefined`
- **Corrigido:** botão MP cobria o botão de configurações ⚙
- Servidor padrão embutido + conexão automática + reconexão
- Mapa padrão não é mais duplicado para os outros jogadores (só o que você cria)
- Servidor com heartbeat, `/health`, limite de jogadores e carimbo de remetente
