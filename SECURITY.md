# Política de Segurança — DishyDroid

## Como reportar uma vulnerabilidade

Reporte vulnerabilidades do **DishyDroid** de forma privada através da aba de segurança deste repositório:

- [Reportar vulnerabilidade em blackthedarkz/dishylink-android](https://github.com/blackthedarkz/dishylink-android/security/advisories/new)

Não envie relatos de bugs ou segurança do app Android para o desenvolvedor do projeto original de PC.

## Versões suportadas

As correções são publicadas sempre na versão mais recente em [Releases](https://github.com/blackthedarkz/dishylink-android/releases/latest) e entregues pelo atualizador integrado do app.

## Escopo

Dentro do escopo:
- Aplicativo Android (`com.blackthedarkz.dishydroid`), `WebView` e ponte nativa (`DishylinkBridge.kt`)
- Servidor proxy HTTP/gRPC-web local em `127.0.0.1` (`LocalProxyServer.kt`)
- Sistema de auto-atualização (`AppUpdater.kt`)
- Gravador local em IndexedDB e armazenamento local da sessão opcional da conta Starlink

Fora do escopo:
- Hardware/firmware Starlink ou serviços `starlink.com` (reportar diretamente à SpaceX).
- Versões desktop/extensão do projeto original [DaveyHert/dishylink](https://github.com/DaveyHert/dishylink).

## Segurança de hardware

Teste apenas em equipamentos Starlink próprios e **nunca** chame `get_ping` (campo 1009) contra o roteador.
