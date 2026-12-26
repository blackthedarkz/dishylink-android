# Changelog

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
