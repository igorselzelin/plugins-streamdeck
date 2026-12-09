# claude-usage.sdPlugin

*[Português](#português) | [English](#english)*

---

## Português

Duas actions do tipo **Keypad** mostrando os medidores reais do plano Pro/Max — os mesmos que aparecem em Configurações → Uso no app do Claude: **Claude Session (5h)** (janela rolante de 5 horas) e **Claude Weekly** (limite semanal). Cada botão mostra um anel de progresso colorido (verde/amarelo/vermelho) e o título alterna, ao clicar, entre **% usado** e **tempo até resetar** (apenas a maior unidade, ex: `4h`, `3d`, `45m`).

Os dados vêm do endpoint OAuth de uso (`/api/oauth/usage`) que o próprio Claude Code usa, autenticado com o token de `~/.claude/.credentials.json` — responde em ~300 ms, sem subir processo. A atualização é **em tempo real**: o plugin observa `~/.claude/projects` e busca o uso novamente depois de atividade em qualquer sessão do Claude Code (VS Code, CLI, WSL), no máximo uma vez a cada 30 s, além de um poll de segurança a cada 2 min. Se a API responder 429 (excesso de pedidos), o plugin espera 1, 2, 4… até 15 min. Se o login expirar, roda `claude -p "/usage" --output-format json --no-session-persistence` uma vez para renovar (**não** usar `--bare`: quebra a autenticação por assinatura).

**Número desatualizado:** sem atualização há mais de 10 min, o anel fica cinza, o valor esmaecido e aparece um ponto laranja. Se nesse meio tempo a janela já resetou, a tecla mostra `--`.

### Build e instalação

```powershell
cd claude-usage.sdPlugin\plugin
npm install
npm run build
```

Feche o Rise Mode Controller / StreamDock completamente antes de executar o build — caso contrário, o deploy falha com `EBUSY` e o plugin passa a exibir um ícone de interrogação no dispositivo. Reabra o app em seguida.

Ou rode `.\deploy.ps1 claude-usage` na raiz do repositório, que faz tudo isso sozinho.

---

## English

Two **Keypad** actions showing the real Pro/Max plan meters — the same ones shown in Settings → Usage in the Claude app: **Claude Session (5h)** (rolling 5-hour window) and **Claude Weekly** (weekly limit). Each button shows a colored progress ring (green/yellow/red), and the title toggles on click between **% used** and **time until reset** (largest unit only, e.g. `4h`, `3d`, `45m`).

Data comes from the OAuth usage endpoint (`/api/oauth/usage`) that Claude Code itself uses, authenticated with the token in `~/.claude/.credentials.json` — ~300 ms, no process spawn. Updates are **real-time**: the plugin watches `~/.claude/projects` and re-fetches usage after activity in any Claude Code session (VS Code, CLI, WSL), at most once every 30 s, plus a 2 min safety-net poll. On HTTP 429 (rate limited) the plugin waits 1, 2, 4… up to 15 min. If the login has expired, it runs `claude -p "/usage" --output-format json --no-session-persistence` once to renew it (do **not** add `--bare`: it breaks subscription auth).

**Stale numbers:** after 10 min without an update the ring turns grey, the value is dimmed and an orange dot appears. If the window has reset in the meantime, the key shows `--`.

### Build and install

```powershell
cd claude-usage.sdPlugin\plugin
npm install
npm run build
```

Fully close Rise Mode Controller / StreamDock before running the build — otherwise the deploy step fails with `EBUSY` and the plugin ends up showing a question-mark icon on the device. Reopen the app afterward.

Or run `.\deploy.ps1 claude-usage` from the repository root, which does all of that by itself.
