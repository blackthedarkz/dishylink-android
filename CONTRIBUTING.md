# Contribuindo com o DishyDroid

Obrigado pelo interesse em contribuir com o **DishyDroid** ([blackthedarkz/dishylink-android](https://github.com/blackthedarkz/dishylink-android)), um monitor independente para Android baseado no projeto open-source [DaveyHert/dishylink](https://github.com/DaveyHert/dishylink) (Licença MIT).

## Segurança de hardware (obrigatório)

- **Nunca chame `get_ping` (campo 1009) no roteador**, em nenhuma frequência (pode causar reinicialização por watchdog do roteador).
- **Não adicione novos loops de polling** contra a antena ou roteador sem necessidade real — reutilize as respostas já coletadas.

## Como compilar localmente

Requisitos: Node.js 22+, JDK 17+, Gradle 8.8+ e Android SDK (API 35).

```bash
npm install
npm run build
rm -rf android/app/src/main/assets/web
cp -r dist android/app/src/main/assets/web
cd android
gradle assembleRelease
```

## Verificações antes de abrir Pull Request

```bash
npm run typecheck
npm run build
```

- Crie sua branch a partir de `main`.
- Descreva claramente as mudanças e como foram testadas no Android.

## Reportando problemas

Abra uma [Issue em blackthedarkz/dishylink-android](https://github.com/blackthedarkz/dishylink-android/issues) com versão do Android e do DishyDroid. Para segurança, veja [SECURITY.md](SECURITY.md).
