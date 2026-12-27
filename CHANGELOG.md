# Changelog

## v0.9 (Kit de Utilidades Práticas + 100% Multilíngue + APK Assinado)

- **Top 3 consumidores de banda ao vivo no Dashboard:** veja na hora quais dispositivos estão puxando mais internet com botão de **Pausar / Retomar** em 1 toque.
- **Monitor de Saúde de Hardware e Cabo/PoE:** detecta e explica em linguagem clara cabo Ethernet limitado a 100 Mbps, superaquecimento/thermal throttle, motores travados, mastro inclinado, fonte quente e atualização pendente.
- **Sentinela Offline em Segundo Plano (Android WorkManager):** opção nas Configurações do App para checar periodicamente sua antena via nuvem e enviar notificação se ela ficar offline (ou quando voltar).
- **Visão Geral Multi-Antena:** nova tela consolidando todas as antenas da sua conta Starlink com status, **Abrir** e **Reiniciar remoto** em 1 toque.
- **Diagnóstico Rápido "Por que está lento?":** checagem em 1 toque (obstrução, latência, cabo 100 Mbps, aquecedor e maior consumidor de banda) + botão para copiar relatório técnico.
- **Alerta de Dispositivo Novo no Wi-Fi:** detecta MACs desconhecidos na sua rede, envia notificação e mostra aviso na aba Rede para marcar como conhecido.
- **Pausa Temporária com Timer:** pause um dispositivo por **30m, 1h, 2h ou Até amanhã** com retomada automática em segundo plano.
- **Estimativa de Custo de Energia + Alerta de Aquecedor:** calcula o gasto diário/mensal em kWh com tarifa editável (moeda automática por idioma) e avisa quando o aquecedor de neve está ligado (>95 W).
- **Bússola Assistida no Celular:** usa o sensor do celular na aba Alinhamento para guiar o giro manual de antenas Starlink Gen 3 e Mini até o azimute alvo.
- **Relatório Técnico para Suporte Starlink:** gera e copia um resumo limpo com firmware, uptime, latência, obstrução, quedas e alertas ativos.
- **100% Multilíngue (PT, EN, ES, FR, DE):** todos os novos recursos e toda a interface do Painel Remoto e Seletor Multi-Antena agora respeitam o idioma escolhido nas configurações.

## v0.8 (Suporte ao F-Droid + APK Assinado)

- **Suporte oficial a builds F-Droid (`fdroid` flavor):** separado o projeto Android nos flavors `github` (com auto-updater + Web OTA) e `fdroid` (sem auto-updater e sem permissão `REQUEST_INSTALL_PACKAGES`).
- **Metadados Fastlane (`en-US` e `pt-BR`)** com ícone oficial e 5 capturas de tela, além da receita pronta em `docs/fdroid/com.blackthedarkz.dishydroid.yml` para submissão no F-Droid e IzzyOnDroid.

## v0.7 (Novo APK Assinado)

- **Novo ícone oficial do DishyDroid:** aplicada a nova arte espacial com antena retangular, anéis orbitais e satélites em órbita como ícone adaptativo Android (compatível com launchers redondos, squircle, quadrados e ícones temáticos), barra superior do app, favicon e README do GitHub.
- **Inclui todas as melhorias das versões OTA v0.3–v0.6 embutidas diretamente no APK:** Painel Remoto redesenhado, seletor multi-antena (abre direto no Wi-Fi local e permite alternar entre todas as antenas da conta), contador real de dispositivos conectados, carregamento automático da aba Rede e configurações/ações remotas da antena e roteador.

## v0.6 (Atualização Web OTA — sem precisar reinstalar o APK)

- **Seletor multi-antena para contas Starlink com mais de uma antena:**
  - Quando o celular está conectado em um Wi-Fi da Starlink, o app abre automaticamente direto na antena conectada localmente (com telemetria em tempo real).
  - Pelo novo seletor na barra superior, é possível alternar com 1 toque para qualquer outra antena / linha de serviço da sua conta Starlink — atualizando Painel Remoto, Dispositivos da Rede, Uso de Dados (faturamento), Configurações da Antena e do Roteador para a antena escolhida — e voltar para o Wi-Fi local quando quiser.
  - Fora da rede Starlink (4G/5G), o seletor permite alternar entre todas as antenas da conta e lembra a última antena escolhida.

## v0.5 (Atualização Web OTA — sem precisar reinstalar o APK)

- **Corrigido contador de Dispositivos marcando 0 no Modo Remoto:** o Painel Remoto agora consulta diretamente a lista real de clientes conectados pelo gateway da conta Starlink (`/cloud/router-clients`), exibindo o número exato de dispositivos conectados em tempo real (em vez do valor `0` desatualizado do cache de telemetria).

## v0.4 (Atualização Web OTA — sem precisar reinstalar o APK)

- **Novo visual espacial do Painel Remoto:**
  - Card principal redesenhado com brilho orbital sutil, ícone da antena com indicador online pulsante, botão circular de atualização e barra de telemetria ao vivo em 3 colunas (**Down / Up / Ping**).
  - Cards de métricas 2×2 com ícones temáticos coloridos, barra de progresso degradê na **Qualidade do sinal**, percentual de céu livre na **Obstrução** e destaque interativo em **Dispositivos**.
  - Seção **Controles Remotos** reorganizada em grid compacto de 2 colunas no celular com ícones coloridos por categoria.
  - Nova pílula translúcida **`Remoto`** na barra superior.

## v0.3 (Atualização Web OTA — sem precisar reinstalar o APK)

- **Painel Remoto (via Conta Starlink) fora da rede:** ao abrir o app nos dados móveis (4G/5G) ou fora da rede local com a conta Starlink conectada, o painel principal agora exibe status remoto da antena (online/offline, tempo ligada, velocidade/latência ao vivo pela nuvem, obstrução, dispositivos conectados, plano e equipamentos) em vez da tela vazia de busca local.
- **Dispositivos da Rede carregados automaticamente pela nuvem:** ao abrir a aba **Rede** fora de casa com a conta conectada, a lista de dispositivos conectados do roteador carrega automaticamente pela conta Starlink (sem precisar clicar em botão extra).
- **Configurações e manutenção da Antena via nuvem:** leitura e edição remota de Derretimento de neve, Programação de repouso, Janela de atualizações, Adiar atualizações, além de **Reiniciar Starlink**, **Guardar/Desdobrar antena** e **Redefinir mapa de obstruções** fora da rede local.
- **Reiniciar Roteador via nuvem:** habilitado o reinício remoto do roteador Starlink pela conta quando fora da rede local.
- **Uso de Dados inteligente:** ao abrir **Uso de dados** fora da rede local, abre automaticamente na aba **Faturamento Starlink** (consumo mensal e diário da conta).
- **Indicador de status na barra superior:** exibe `Remoto (Nuvem)` em azul quando conectado remotamente pela conta Starlink.

## v0.2

- **Reconexão instantânea ao voltar do segundo plano:** pausado o polling da antena enquanto o app está minimizado (evitando falsos timeouts/desconexões) e adicionado hook nativo `onResume()` em `MainActivity.kt` + `LocalProxyServer.onAppResumed()` para zerar backoff, limpar sockets ociosos e reconectar em milissegundos.
- **Releases OTA inteligentes (somente web quando não houver mudança nativa):** o workflow agora envia apenas `web-bundle.zip` quando não há alterações em `android/`, aplicando correções automaticamente sem precisar reinstalar o APK.

## v0.1

- Lançamento inicial do **DishyDroid** (`com.blackthedarkz.dishydroid`) — porte independente para Android baseado no projeto open-source [DaveyHert/dishylink](https://github.com/DaveyHert/dishylink) (Licença MIT).
- Nova identidade visual própria **DishyDroid** com logo vetorial espacial e Android Adaptive Icon (`ic_launcher_foreground.xml` / `ic_launcher_background.xml`).
- Proxy HTTP/gRPC-web nativo em Kotlin (`127.0.0.1`) com suporte a dados móveis (detecção via `ConnectivityManager`, circuit-breaker LAN e proteção contra crash de socket).
- Gravador de histórico local em IndexedDB no próprio aparelho (energia, tráfego, latência, quedas, obstruções e consumo por dispositivo).
- Vista de Satélites 3D ao vivo via CelesTrak (cache local de 6h + fallback), gesto de pinça com 2 dedos (*pinch-to-zoom*) e botões `+` / `−`.
- Adaptação automática de safe-area (`FrameLayout` com insets de barra de status, notch e botões de navegação).
- Sistema de auto-atualização integrado com popup personalizado, changelog formatado, barra de progresso em tempo real e verificação manual em Configurações.
- Seção **Sobre e Licenças** dentro do aplicativo com aviso de independência, créditos ao projeto original e texto integral da Licença MIT.
