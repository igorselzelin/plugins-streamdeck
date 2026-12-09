# pc.sdPlugin

*[Português](#português) | [English](#english)*

---

## Português

Informações do PC, o modo G de notebooks Dell e um visualizador de áudio (categoria **PC** na lista de actions). Todas são do tipo **Keypad**.

| Action | O que mostra |
|---|---|
| **GPU Usage** | Uso da placa de vídeo |
| **GPU Temperature** | Temperatura da placa de vídeo, em °C |
| **CPU Usage** | Uso do processador |
| **RAM Usage** | Memória em uso |
| **G-Mode (Boost)** | Liga e desliga o modo G do notebook Dell (fundo vermelho = ligado) |
| **CPU Temperature** | Temperatura do processador; apertar alterna para a rotação das ventoinhas |
| **Audio Visualizer** | Barras que acompanham o som do PC |

**Monitor:** anel verde, amarelo ou vermelho conforme o valor, atualizado a cada 2 s enquanto a tecla está na tela. Apertar abre o Gerenciador de Tarefas. A GPU é lida pelo `nvidia-smi`, então só funciona com placa **NVIDIA** (sem ele a tecla mostra `--`). Em notebook, consultar a placa a mantém acordada: com as teclas de GPU na tela o consumo de bateria é um pouco maior.

### Modo G e temperatura da CPU (notebooks Dell série G)

Feito e pensado para o **Dell G15 5530**. A interface de firmware da Dell (a mesma do Alienware Command Center) só aceita administrador, então essas duas teclas precisam de um passo único, que cria a tarefa agendada `StreamDockGMode` (o Windows pede permissão):

> **Estado:** essas duas teclas só foram testadas com firmware simulado. Falta confirmar num G15 de verdade os códigos da Dell e os sensores.

```powershell
.\pc.sdPlugin\install-gmode.ps1              # instalar ou atualizar
.\pc.sdPlugin\install-gmode.ps1 -Uninstall   # remover
```

Sem esse passo, a tecla do modo G mostra **SETUP**. A tarefa não roda na inicialização: o plugin a dispara quando uma dessas teclas aparece, e ela se fecha um minuto depois que somem. O que roda como administrador é o texto de `gmode-helper.ps1` copiado para dentro da tarefa (editar o arquivo não muda nada até reinstalar). Ele só responde ao seu usuário e só a três pedidos fixos: ver o estado, alternar o modo G e listar sensores. Ao desligar o modo G, o plugin volta ao modo térmico anterior, ou ao equilibrado se não souber qual era.

**Visualizador:** coloque a action em várias teclas (no Vision 01, as 6) e elas formam um desenho só; cada tecla descobre sua parte pela posição. Apertar qualquer uma troca as cores. Ele reage a tudo que sai pelo dispositivo de áudio padrão (música, vídeo, jogo), não ao microfone. Nada é gravado: um auxiliar em PowerShell/C# (captura *loopback* da API de áudio do Windows) calcula só o nível de 12 faixas de frequência, e fica rodando apenas enquanto o visualizador está na tela. Se as teclas parecerem atrasadas em relação ao som, aumente `FRAME_MS` em `plugin/features/visualizer.js`.

### Build e instalação

```powershell
cd pc.sdPlugin\plugin
npm install
cd ..\..
.\deploy.ps1 pc
```

---

## English

PC readings, Dell G-Mode and an audio visualizer (**PC** category in the action list). All actions are **Keypad** type.

| Action | What it shows |
|---|---|
| **GPU Usage** | Graphics card load |
| **GPU Temperature** | Graphics card temperature, in °C |
| **CPU Usage** | Processor load |
| **RAM Usage** | Memory in use |
| **G-Mode (Boost)** | Turns the Dell laptop's G-Mode on and off (red background = on) |
| **CPU Temperature** | Processor temperature; press to switch to fan speed |
| **Audio Visualizer** | Bars that follow the PC's sound |

**Monitor:** a green, yellow or red ring depending on the value, updated every 2 s while the key is on screen. Pressing opens Task Manager. The GPU is read through `nvidia-smi`, so it needs an **NVIDIA** card (without it the key shows `--`). On a laptop, querying the card keeps it awake: battery drain is a bit higher while the GPU keys are on screen.

### G-Mode and CPU temperature (Dell G-series laptops)

Built for the **Dell G15 5530**. Dell's firmware interface (the one Alienware Command Center uses) only accepts administrators, so these two keys need a one-time step that creates the `StreamDockGMode` scheduled task (Windows asks for permission):

> **Status:** these two keys have only been tested against simulated firmware. The Dell codes and sensors still need confirming on a real G15.

```powershell
.\pc.sdPlugin\install-gmode.ps1              # install or update
.\pc.sdPlugin\install-gmode.ps1 -Uninstall   # remove
```

Without it, the G-Mode key shows **SETUP**. The task does not run at startup: the plugin starts it when one of these keys shows up, and it exits a minute after they are gone. What runs elevated is the text of `gmode-helper.ps1` copied into the task (editing the file changes nothing until you reinstall). It only answers your user, and only three fixed requests: read the state, toggle G-Mode and list sensors. When G-Mode is switched off, the plugin goes back to the previous thermal mode, or to balanced if it doesn't know it.

**Visualizer:** place the action on several keys (all 6 on the Vision 01) and together they form one picture; each key works out its piece from its position. Press any of them to change colors. It reacts to everything sent to the default audio device (music, video, games), not to the microphone. Nothing is recorded: a PowerShell/C# helper (loopback capture through the Windows audio API) only computes the level of 12 frequency bands, and runs only while the visualizer is on screen. If the keys seem to lag behind the sound, raise `FRAME_MS` in `plugin/features/visualizer.js`.

### Build and install

```powershell
cd pc.sdPlugin\plugin
npm install
cd ..\..
.\deploy.ps1 pc
```
