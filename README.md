# <img src="docs/logo.png" alt="DishyDroid" width="38" height="38" align="top"> DishyDroid

*Monitor local independente para antenas Starlink no Android (baseado no projeto open-source Dishylink).*

> **Aviso de Independência**
>
> O **DishyDroid** é um aplicativo independente e não oficial para Android, mantido por **blackthedarkz** e **sem qualquer vínculo ou afiliação com Davey Hert (criador do Dishylink) nem com a SpaceX / Starlink**.

Aplicativo Android open-source para monitorar e controlar sua antena e roteador Starlink diretamente pela rede local (LAN), continuando funcional mesmo durante quedas de internet — e operando também em dados móveis (4G/5G) com **Painel Remoto**, **seletor multi-antena**, gerenciamento de dispositivos, configurações da antena/roteador, histórico local e satélites 3D.

## Capturas de Tela

<table>
  <tr>
    <td align="center" width="20%">
      <img src="docs/screenshots/local-dashboard.png" alt="Painel Local Wi-Fi DishyDroid" width="180" /><br />
      <sub><b>Painel Local (Wi-Fi)</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/remote-dashboard.png" alt="Painel Remoto DishyDroid" width="180" /><br />
      <sub><b>Painel Remoto (Nuvem)</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/dish-selector.png" alt="Seletor Multi-Antena" width="180" /><br />
      <sub><b>Seletor Multi-Antena</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/network-devices.png" alt="Dispositivos Conectados" width="180" /><br />
      <sub><b>Rede e Dispositivos</b></sub>
    </td>
    <td align="center" width="20%">
      <img src="docs/screenshots/settings-dish.png" alt="Configurações da Antena" width="180" /><br />
      <sub><b>Configurações</b></sub>
    </td>
  </tr>
</table>

## Download

Baixe o APK assinado mais recente em [Releases](https://github.com/blackthedarkz/dishylink-android/releases/latest) (`DishyDroid-v<versão>-android.apk`).

1. Instale o APK no seu Android (habilite a instalação de fontes desconhecidas se solicitado).
2. Conecte o celular ao **Wi-Fi da sua Starlink** e abra o **DishyDroid** — os dados da antena e do roteador aparecem automaticamente.
3. Fora de casa (4G/5G), conecte sua **Conta Starlink** para acompanhar status ao vivo, gerenciar dispositivos, alterar configurações e alternar entre múltiplas antenas.

---

## Como funciona por dentro

O **DishyDroid** combina a interface web completa (React + TypeScript + WebGL) com uma camada nativa em Kotlin embutida no próprio APK (`com.blackthedarkz.dishydroid`) — **sem servidor externo, sem nuvem própria e sem telemetria**.

```mermaid
flowchart LR
    UI["Interface DishyDroid\n(Android WebView + WebGL + IndexedDB)"]
    Proxy["LocalProxyServer.kt\n(HTTP/1.1 em 127.0.0.1)"]
    Bridge["DishylinkBridge.kt\n(IP Wi-Fi, Notificações, Login, Tema)"]
    Updater["AppUpdater.kt\n(GitHub Releases APK + OTA)"]

    Dish["Antena Starlink\n192.168.100.1:9201 (gRPC-web)"]
    Router["Roteador Starlink\n192.168.1.1:9001 (gRPC-web)"]
    CelesTrak["CelesTrak\nEfemérides TLE (cache 6h)"]
    Cloud["Starlink Cloud (opcional)\napi.starlink.com"]

    UI <--> Proxy
    UI <--> Bridge
    Proxy <--> Dish
    Proxy <--> Router
    Proxy <--> CelesTrak
    Proxy <--> Cloud
    Updater -.->|"DishyDroid-*.apk / web-bundle.zip"| Proxy
```

### 1. Servidor Proxy Nativo em Kotlin (`LocalProxyServer.kt`)
- Sobe localmente em `127.0.0.1` com `OkHttp ConnectionPool`, `TCP_NODELAY`, pool fixo de threads e blindagem total contra erros de socket (`Broken pipe`).
- **Antena (`/dishy/*` → `192.168.100.1:9201`) e Roteador (`/router/*` → `192.168.1.1:9001`):** proxy gRPC-web binário direto pela LAN (suporta IPs customizados e nunca chama `get_ping` / campo 1009).
- **Suporte a dados móveis (4G/5G):** detecção automática de rede via `ConnectivityManager` + circuit-breaker de 6 s para não travar o app quando fora do Wi-Fi da Starlink.
- **Satélites ao vivo (`/celestrak/*`):** cliente dedicado com redirects, timeout de 45 s, fallback entre `sup-gp.php` e `gp.php` e cache em disco de 6 horas.
- **Conta Starlink opcional (`/starlink-proxy`):** restrito a `api.starlink.com` e `starlink.com`, com rotação automática de tokens `Access.V1` e sessão mantida apenas no aparelho.

### 2. Gravador de Histórico Local (`src/android/androidRecorder.ts`)
- Grava energia (W/kWh), volume de dados, latência, amostras de 1 Hz, quedas, alertas térmicos, snapshots horários de obstrução e uso por dispositivo no **IndexedDB local** do celular.

### 3. Integração Nativa Android (`MainActivity.kt`, `DishylinkBridge.kt` e `AppUpdater.kt`)
- **Safe-area automática:** `WebView` dentro de `FrameLayout` com insets nativos (`systemBars + displayCutout + ime`).
- **Mapa 3D no celular:** pinça com 2 dedos (*pinch-to-zoom*) + botões flutuantes `+` / `−`.
- **Auto-atualização integrada:** verifica a última release no GitHub e exibe popup personalizado com changelog formatado e barra de progresso em tempo real (além do botão manual **Verificar** em Configurações → Aplicativo).

---

## Compilar a partir do código-fonte

Requisitos: Node.js 22+, JDK 17+, Gradle 8.8+, Android SDK (API 35).

```bash
npm install
npm run build
rm -rf android/app/src/main/assets/web
cp -r dist android/app/src/main/assets/web
cd android
gradle assembleRelease
```

---

## Créditos e Licença

- **Projeto original:** [DaveyHert/dishylink](https://github.com/DaveyHert/dishylink) (criado por Davey Hert) — todos os créditos da base original de monitoramento, interface, decodificação gRPC-web e domo 3D pertencem ao projeto original.
- **Licença:** MIT — consulte [LICENSE](LICENSE), [PRIVACY.md](PRIVACY.md), [SECURITY.md](SECURITY.md) e [DISCLAIMER.md](DISCLAIMER.md).
