# Política de Privacidade — DishyDroid

O **DishyDroid** ([blackthedarkz/dishylink-android](https://github.com/blackthedarkz/dishylink-android)) é um aplicativo Android open-source, independente e sem telemetria própria para monitorar e controlar sua Starlink localmente.

## 1. Armazenamento local (IndexedDB)
- Toda a telemetria coletada da antena e do roteador (download, upload, latência, consumo de energia, obstruções, quedas, eventos térmicos, temperaturas de rádio e dispositivos na rede) é salva exclusivamente no **IndexedDB local** do seu Android.
- Não existe servidor backend, analytics ou envio de telemetria para terceiros.

## 2. Login opcional na conta Starlink (WebView local)
- Caso você opte por conectar sua conta Starlink, o aplicativo abre uma WebView local de autenticação para `starlink.com`.
- O cookie de sessão capturado é armazenado **apenas localmente** nas `SharedPreferences` privadas do aplicativo no aparelho.
- A sessão é enviada exclusivamente para `api.starlink.com` e `starlink.com` através do proxy local em `127.0.0.1`, unicamente para exibir plano/faturamento e executar controles do roteador solicitados por você.
- Desconectar a conta no app remove imediatamente o cookie salvo no aparelho.

## 3. Serviços externos consultados
- **GitHub Releases (`api.github.com/repos/blackthedarkz/dishylink-android/releases/latest`):** consultado na abertura do app (ou manualmente em Configurações) apenas para verificar se existe uma nova versão OTA/APK disponível. Nenhum dado pessoal ou da sua rede é enviado nessa consulta.
- **CelesTrak (`celestrak.org`):** download das efemérides orbitais (TLE) da constelação Starlink para a Vista de Satélites 3D (com cache local de 6 horas em disco).
- **Cloudflare (`speed.cloudflare.com`):** acessado apenas quando você inicia manualmente um teste de velocidade.

## 4. Código aberto e contato
Todo o código-fonte é público em [blackthedarkz/dishylink-android](https://github.com/blackthedarkz/dishylink-android) (baseado no projeto original [DaveyHert/dishylink](https://github.com/DaveyHert/dishylink), Licença MIT). Dúvidas sobre privacidade podem ser abertas via [Issues](https://github.com/blackthedarkz/dishylink-android/issues).
