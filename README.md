# plugins-streamdeck

*[Português](#português) | [English](#english)*

---

## Português

Plugins para o **Rise Mode Vision 01 Sound**, um dispositivo compatível com o SDK do **HotSpot StreamDock** (clone da arquitetura Elgato Stream Deck). Transformam o dispositivo num painel de controle de **Spotify**, **Discord**, **Claude Code** e do soundboard **SYNK**: capa do álbum, voltar e passar música, volume, seek, shuffle, mute/deafen/câmera, cotas de uso do plano Claude, um mascote animado, teclas que tocam e param sons do SYNK, monitor do PC, modo G de notebooks Dell e um visualizador de áudio. As teclas do aparelho ficam em 3 colunas × 2 linhas.

### Plugins

Cada serviço é um único plugin com várias actions, então aparece como uma só categoria na lista do StreamDock.

| Plugin | Actions |
|---|---|
| [`spotify.sdPlugin`](spotify.sdPlugin/README.md) | **Now Playing** (capa do álbum com animações de toque a 30 fps, dissolve entre faixas e atualização em ~1 s; mostra **Reconectar** se o Spotify revogar a autorização), **Previous Track** / **Next Track**, **Giant Cover** (a capa inteira distribuída por várias teclas), **Volume / Mute** (knob), **Seek ±5s** (knob), **Shuffle** (ícone verde quando ativo) e **Queue** (atalho Alt+Shift+Q) |
| [`discord.sdPlugin`](discord.sdPlugin/README.md) | **Mute**, **Deafen**, **Camera** e **Hang Up** — traz o Discord para a frente, envia o atalho e devolve o foco à janela anterior. **Mute** e **Deafen** têm a opção de funcionar sem trazer o Discord para a frente |
| [`claude-usage.sdPlugin`](claude-usage.sdPlugin/README.md) | **Claude Session (5h)** e **Claude Weekly**: anel de progresso do uso real do plano Pro/Max, atualizado em tempo real; clique alterna entre % usado e tempo até o reset. Número desatualizado fica cinza com um ponto laranja |
| [`clawd.sdPlugin`](clawd.sdPlugin/manifest.json) | Clawd, o mascote pixelado do Claude Code: anda entre os botões onde for colocado e reage ao estado do Claude Code (ocioso, trabalhando etc.); clique para cumprimentá-lo |
| [`synk.sdPlugin`](synk.sdPlugin/README.md) | **Play Sound**, **Play / Stop Sound**, **Stop Sound**, **Stop All**, **Mute Effects**, **Effects Volume** (knob, 0–200 %) e **SYNK Status** — o som é escolhido numa lista vinda do SYNK; borda verde e barra de progresso enquanto toca, animação de toque, respeita a imagem e o título que você define no Rise Mode |
| [`pc.sdPlugin`](pc.sdPlugin/README.md) | **GPU Usage**, **GPU Temperature**, **CPU Usage**, **RAM Usage** (anéis coloridos; clique abre o Gerenciador de Tarefas), **G-Mode** e **CPU Temperature** (notebooks Dell série G) e **Audio Visualizer** (barras que acompanham o som, espalhadas pelas teclas) |

### De onde vêm os dados

| Plugin | Fonte | Observações |
|---|---|---|
| Spotify | **Spotify Web API** (OAuth: Client ID, Client Secret, Refresh Token) | Exige conta **Premium** para os comandos de reprodução. Credenciais em `plugin/config.js` (não versionado). Todas as actions compartilham o mesmo token. Queue é a exceção: simula um atalho de teclado |
| Discord | Atalhos de teclado simulados | Os atalhos precisam estar configurados no Discord. Se o app estiver só na bandeja, nada acontece (exceto Mute/Deafen no modo sem foco) |
| Claude Usage | Endpoint OAuth de uso do próprio Claude Code (`/api/oauth/usage`), com `claude -p "/usage"` para renovar o login expirado | Observa `~/.claude/projects` e rebusca após atividade (no máximo a cada 30 s), mais um poll de segurança de 2 min; em caso de 429, espera antes de tentar de novo |
| Clawd | Estado local do Claude Code | Sem API externa |
| PC | `nvidia-smi`, contadores do Windows e captura *loopback* do áudio | Sem rede. A GPU exige placa NVIDIA; o áudio não é gravado. Modo G e temperatura da CPU usam o firmware da Dell por uma tarefa agendada elevada |
| SYNK | Engine local do SYNK, por **named pipe** do Windows (sem rede, sem porta TCP) | Descobre o SYNK por `%LOCALAPPDATA%\SYNK\ipc.json` e autentica com HMAC-SHA256 (o token nunca trafega). Reconecta sozinho quando o SYNK abre/fecha. Teclas guardam só o ID do som, nunca caminho de arquivo |

### Migração do AutoHotkey

O antigo `comandos.ahk` (teclas F18–F23) foi substituído por botões, sem AutoHotkey rodando:

| Antigo | Agora |
|---|---|
| F18 | Spotify → **Shuffle** (via Web API, sem simular tecla) |
| F19 | Spotify → **Queue** (Alt+Shift+Q) |
| F20 | Discord → **Mute** (Ctrl+Shift+M) |
| F21 | Discord → **Deafen** (Ctrl+Shift+D) |
| F22 | Discord → **Camera** (Ctrl+Shift+V, depois Enter) |
| F23 | Discord → **Hang Up** (Ctrl+Shift+E) |

Para os botões de atalho, um processo PowerShell auxiliar fica aberto (usa `user32.dll` para trocar o foco e enviar as teclas), então só o primeiro clique após abrir o app é mais lento.

### Arquitetura

Cada pasta `*.sdPlugin` é um plugin autocontido: `manifest.json` declara suas actions e o plugin roda como **um processo Node.js** (`plugin/index.js`), comunicando com o host via WebSocket. O build empacota tudo num bundle único (via [`ncc`](https://github.com/vercel/ncc)) e o publica em `%APPDATA%\HotSpot\StreamDock\plugins\`.

- **Várias actions por plugin.** Cada plugin hospeda todas as suas actions no mesmo processo. No Spotify e no PC cada recurso fica em `plugin/features/` (no Discord, numa tabela em `plugin/index.js`) e se registra com `plugin.registerAction(uuid, new Actions({...}))`.
- **Despacho por UUID completo.** O código base do SDK roteava eventos pelo último trecho do UUID (`...action1`). Como vários UUIDs terminam em `action1`, o `plugin/utils/plugin.js` desses plugins consulta primeiro o UUID completo. Os UUIDs antigos foram mantidos, então botões já posicionados continuam funcionando.
- **Autenticação compartilhada (Spotify).** `plugin/spotifyApi.js` guarda as funções HTTP e um único token de acesso, renovado uma vez para todas as actions.
- **Animações rápidas (Spotify e SYNK).** Cada quadro é desenhado direto em buffers RGBA e codificado com `jpeg-js` (`plugin/raster.js` de cada plugin), chegando a 30 fps nas teclas de 126×126.
- **Logs.** Um arquivo por dia em `plugin/log/`, dentro da pasta instalada; os com mais de 14 dias são apagados quando o plugin inicia (e o build zera a pasta).
- **Uma conexão só (SYNK).** `synk/transport.js` fala o protocolo, `synk/supervisor.js` mantém uma única conexão com reconexão controlada e `synk/api.js` mapeia as teclas para comandos. Imagens personalizadas são lidas (somente leitura) dos perfis do Rise Mode, para que as animações sejam desenhadas por cima delas.

#### Adicionar uma action

1. Declare-a em `manifest.json` (UUID único, ícone, `Controllers`). Se a action tiver configurações, declare também `PropertyInspectorPath` e crie `propertyInspector/<nome>/index.html`.
2. Crie `plugin/features/<nome>.js` (ou uma entrada na tabela do Discord) e chame `plugin.registerAction('<uuid>', new Actions({...}))`.
3. No Spotify e no PC, adicione o `require` correspondente em `plugin/index.js`.
4. Rode o build.

### Build

Em cada plugin:

```powershell
cd <plugin>.sdPlugin\plugin
npm install
npm run build
```

Feche o Rise Mode Controller / StreamDock completamente antes do build, senão o deploy falha com `EBUSY` e o plugin aparece com ícone de interrogação. Requisitos, credenciais e detalhes ficam no README de cada plugin.

Para não fazer isso na mão, o `deploy.ps1` na raiz fecha o app, compila, instala e reabre (se algum build falhar, ele avisa):

```powershell
.\deploy.ps1                  # todos os plugins
.\deploy.ps1 spotify discord  # só estes
```

O `synk.sdPlugin` tem testes automatizados (`npm test`, e `npm run test:app` para rodar no mesmo runtime Node 18.5 que o Rise Mode usa).

### Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Plugin com ícone de interrogação | Build feito com o app aberto (`EBUSY`). Feche o app, rode o build de novo e reabra |
| Botão vazio depois de atualizar | Arraste a action de novo da lista (categoria **Spotify**, **Discord**, **SYNK** ou **PC**) |
| Tecla do Spotify mostra **Reconectar** | O Spotify revogou a autorização; veja como reconectar no [README do Spotify](spotify.sdPlugin/README.md) |
| Tecla do modo G mostra **SETUP** | Falta rodar o `install-gmode.ps1`; veja o [README do PC](pc.sdPlugin/README.md) |
| Anel do Claude cinza com ponto laranja | Sem atualização há mais de 10 min (limite de pedidos, login expirado ou sem rede); veja o log do plugin |
| Botão de atalho não faz nada | O app (Discord/Spotify) está só na bandeja, sem janela visível, ou o atalho não está configurado nele |
| Teclas do SYNK mostram OFFLINE | O SYNK está fechado (elas voltam sozinhas quando ele abre) ou é uma versão antiga do SYNK, sem `ipc.json` |
| Volume ou seek não respondem ao knob | O formato do evento `dialRotate` não é documentado; veja o payload bruto em `plugin/log/*.log` e ajuste `rotationSign()` |
| Qualquer erro | Log em `plugin/log/*.log`, dentro da pasta instalada do plugin |

### Licença

Distribuído sob a licença [MIT](LICENSE).

---

## English

Plugins for the **Rise Mode Vision 01 Sound**, a device compatible with the **HotSpot StreamDock** SDK (a clone of the Elgato Stream Deck architecture). They turn the device into a control panel for **Spotify**, **Discord**, **Claude Code**, and the **SYNK** soundboard: album art, previous and next track, volume, seek, shuffle, mute/deafen/camera, Claude plan usage quotas, an animated mascot, keys that play and stop SYNK sounds, a PC monitor, Dell laptops' G-Mode and an audio visualizer. The device's keys are laid out in 3 columns × 2 rows.

### Plugins

Each service is a single plugin with several actions, so it shows up as one category in the StreamDock list.

| Plugin | Actions |
|---|---|
| [`spotify.sdPlugin`](spotify.sdPlugin/README.md) | **Now Playing** (album art with 30 fps touch animations, a dissolve between tracks and ~1 s updates; shows **Reconectar** if Spotify revokes the authorization), **Previous Track** / **Next Track**, **Giant Cover** (the whole cover spread over several keys), **Volume / Mute** (knob), **Seek ±5s** (knob), **Shuffle** (green icon when on) and **Queue** (Alt+Shift+Q hotkey) |
| [`discord.sdPlugin`](discord.sdPlugin/README.md) | **Mute**, **Deafen**, **Camera** and **Hang Up** — brings Discord to the front, sends the hotkey, and returns focus to the previous window. **Mute** and **Deafen** can optionally work without bringing Discord to the front |
| [`claude-usage.sdPlugin`](claude-usage.sdPlugin/README.md) | **Claude Session (5h)** and **Claude Weekly**: progress ring for real Pro/Max plan usage, updated in real time; click toggles between % used and time until reset. Stale numbers turn grey with an orange dot |
| [`clawd.sdPlugin`](clawd.sdPlugin/manifest.json) | Clawd, the pixel-art Claude Code mascot: walks across whichever buttons he is placed on and reacts to Claude Code's state (idle, working, etc.); click to say hi |
| [`synk.sdPlugin`](synk.sdPlugin/README.md) | **Play Sound**, **Play / Stop Sound**, **Stop Sound**, **Stop All**, **Mute Effects**, **Effects Volume** (knob, 0–200 %) and **SYNK Status** — sounds are picked from a list that comes from SYNK; green border and progress bar while playing, touch animations, and it keeps the image and title you set in Rise Mode |
| [`pc.sdPlugin`](pc.sdPlugin/README.md) | **GPU Usage**, **GPU Temperature**, **CPU Usage**, **RAM Usage** (colored rings; click opens Task Manager), **G-Mode** and **CPU Temperature** (Dell G-series laptops) and **Audio Visualizer** (bars that follow the sound, spread across the keys) |

### Where the data comes from

| Plugin | Source | Notes |
|---|---|---|
| Spotify | **Spotify Web API** (OAuth: Client ID, Client Secret, Refresh Token) | Needs a **Premium** account for playback commands. Credentials in `plugin/config.js` (untracked). All actions share one token. Queue is the exception: it simulates a keyboard hotkey |
| Discord | Simulated keyboard hotkeys | The hotkeys must be configured in Discord. If the app is only in the tray, nothing happens (except Mute/Deafen in no-focus mode) |
| Claude Usage | Claude Code's own OAuth usage endpoint (`/api/oauth/usage`), using `claude -p "/usage"` to renew an expired login | Watches `~/.claude/projects` and re-fetches after activity (at most every 30 s), plus a 2 min safety-net poll; on 429 it waits before retrying |
| Clawd | Local Claude Code state | No external API |
| PC | `nvidia-smi`, Windows counters and loopback audio capture | No network. GPU readings need an NVIDIA card; audio is not recorded. G-Mode and CPU temperature use Dell firmware through an elevated scheduled task |
| SYNK | The local SYNK engine, over a Windows **named pipe** (no network, no TCP port) | Finds SYNK through `%LOCALAPPDATA%\SYNK\ipc.json` and authenticates with HMAC-SHA256 (the token never crosses the pipe). Reconnects by itself when SYNK opens/closes. Keys store only the sound ID, never a file path |

### AutoHotkey migration

The old `comandos.ahk` (F18–F23 keys) was replaced by buttons, with no AutoHotkey running:

| Old | Now |
|---|---|
| F18 | Spotify → **Shuffle** (via Web API, no simulated keys) |
| F19 | Spotify → **Queue** (Alt+Shift+Q) |
| F20 | Discord → **Mute** (Ctrl+Shift+M) |
| F21 | Discord → **Deafen** (Ctrl+Shift+D) |
| F22 | Discord → **Camera** (Ctrl+Shift+V, then Enter) |
| F23 | Discord → **Hang Up** (Ctrl+Shift+E) |

For the hotkey buttons, a helper PowerShell process stays open (using `user32.dll` to switch focus and send keystrokes), so only the first press after the app opens is slower.

### Architecture

Each `*.sdPlugin` folder is a self-contained plugin: `manifest.json` declares its actions and the plugin runs as **one Node.js process** (`plugin/index.js`), communicating with the host over WebSocket. The build bundles everything into a single file (via [`ncc`](https://github.com/vercel/ncc)) and deploys it to `%APPDATA%\HotSpot\StreamDock\plugins\`.

- **Several actions per plugin.** Each plugin hosts all its actions in the same process. In Spotify and PC each feature lives in `plugin/features/` (in Discord, in a table in `plugin/index.js`) and registers itself with `plugin.registerAction(uuid, new Actions({...}))`.
- **Dispatch by full UUID.** The SDK's base code routed events by the last segment of the UUID (`...action1`). Since several UUIDs end in `action1`, these plugins' `plugin/utils/plugin.js` look up the full UUID first. The old UUIDs were kept, so buttons already placed keep working.
- **Shared authentication (Spotify).** `plugin/spotifyApi.js` holds the HTTP helpers and a single access token, refreshed once for all actions.
- **Fast animations (Spotify and SYNK).** Every frame is drawn straight on RGBA buffers and encoded with `jpeg-js` (each plugin's `plugin/raster.js`), reaching 30 fps on the 126×126 keys.
- **Logs.** One file per day in `plugin/log/`, inside the installed folder; files older than 14 days are deleted when the plugin starts (and a build empties the folder).
- **A single connection (SYNK).** `synk/transport.js` speaks the protocol, `synk/supervisor.js` keeps one connection with controlled reconnection, and `synk/api.js` maps keys to commands. Custom key images are read (read-only) from the Rise Mode profiles, so animations are drawn on top of them.

#### Adding an action

1. Declare it in `manifest.json` (unique UUID, icon, `Controllers`). If the action has settings, also declare `PropertyInspectorPath` and create `propertyInspector/<name>/index.html`.
2. Create `plugin/features/<name>.js` (or an entry in Discord's table) and call `plugin.registerAction('<uuid>', new Actions({...}))`.
3. For Spotify and PC, add the matching `require` in `plugin/index.js`.
4. Run the build.

### Build

In each plugin:

```powershell
cd <plugin>.sdPlugin\plugin
npm install
npm run build
```

Fully close Rise Mode Controller / StreamDock before building, otherwise the deploy step fails with `EBUSY` and the plugin shows a question-mark icon. Requirements, credentials, and details are in each plugin's own README.

To avoid doing that by hand, `deploy.ps1` at the root closes the app, builds, installs and reopens it (and reports any failed build):

```powershell
.\deploy.ps1                  # every plugin
.\deploy.ps1 spotify discord  # only these
```

`synk.sdPlugin` has automated tests (`npm test`, and `npm run test:app` to run on the same Node 18.5 runtime Rise Mode uses).

### Troubleshooting

| Symptom | Likely cause |
|---|---|
| Plugin shows a question-mark icon | Built while the app was open (`EBUSY`). Close the app, rebuild, and reopen |
| Empty button after an update | Drag the action again from the list (**Spotify**, **Discord**, **SYNK** or **PC** category) |
| A Spotify key shows **Reconectar** | Spotify revoked the authorization; see how to reconnect in the [Spotify README](spotify.sdPlugin/README.md) |
| The G-Mode key shows **SETUP** | `install-gmode.ps1` has not been run yet; see the [PC README](pc.sdPlugin/README.md) |
| Claude ring is grey with an orange dot | No update for over 10 min (rate limit, expired login or no network); check the plugin log |
| A hotkey button does nothing | The app (Discord/Spotify) is only in the tray with no visible window, or the hotkey isn't configured in it |
| SYNK keys show OFFLINE | SYNK is closed (they come back by themselves when it opens), or it is an old SYNK build without `ipc.json` |
| Volume or seek ignore the knob | The `dialRotate` event format isn't documented; check the raw payload in `plugin/log/*.log` and adjust `rotationSign()` |
| Any other error | Log in `plugin/log/*.log`, inside the plugin's installed folder |

### License

Distributed under the [MIT](LICENSE) license.
