# App Mobile (Marco 5)

React Native + TypeScript com Expo (SDK 58) e expo-router. Fala com o
aparelho por BLE conforme [`docs/ble_protocol.md`](../../docs/ble_protocol.md)
e com o backend conforme [`contracts/openapi.yaml`](../../contracts/openapi.yaml).
Push via FCM.

> Regra de produto: o recurso de anomalia se chama **"alerta de queda
> anormal de nível"** e o app não promete detectar microvazamentos em
> caixas com boia ligada à rede.

## Telas

| Rota | Conteúdo |
|---|---|
| `/login`, `/register` | Conta (sessão em `expo-secure-store`, refresh automático do token) |
| `/` | Lista das caixas: nível, volume, situação (online, sem leitura, sensor com problema) |
| `/device/[id]` | Tanque, gráfico 24 h / 7 d / 30 d com faixa mín–máx, alertas, comandos, remover |
| `/device/[id]/config` | Calibração, limiares de alerta, intervalos (mesmas regras do backend) |
| `/device/[id]/wifi` | Trocar o Wi-Fi de um monitor já vinculado (pareamento pelo botão ou modo de recuperação) |
| `/add` | Assistente de instalação via BLE |

### Assistente de instalação (`/add`)

1. **Etiqueta:** lê o QR (ou o PoP digitado) e escolhe o aparelho `NIVEL-XXXX`.
2. **Conexão:** sessão BLE Security 2 (usuário `wifiprov`, senha = PoP).
3. **Calibração:** o usuário digita as distâncias (trena) ou usa a leitura
   ao vivo do sensor (`calib`, `op: measure`) se a caixa estiver vazia ou
   cheia naquele momento.
4. **Wi-Fi:** lista de redes vista pelo próprio aparelho (obrigatória no iOS).
5. **Nome** da caixa.
6. **Vínculo:** pede um claim token, envia `claim` e as credenciais e
   consulta `status` até `CLOUD_BOUND`. Se o claim for rejeitado, tenta mais
   uma vez com um token novo. Depois espera o aparelho aparecer na API,
   renomeia e grava a calibração (`PUT /config`). Se essa última parte falhar,
   as medidas ficam guardadas no celular e o app avisa até elas serem salvas.

A lógica do fluxo fica em `src/lib/onboarding/flow.ts` e não depende da
biblioteca BLE. Por isso é testada contra um aparelho simulado.

### Formato do QR da etiqueta

O formato é o da Espressif, compatível com os apps oficiais:

```json
{"ver":"v1","name":"NIVEL-A1B2","pop":"k3j9x2qz","transport":"ble"}
```

## Configuração

| Variável | Uso |
|---|---|
| `EXPO_PUBLIC_API_URL` | URL do backend (padrão `http://10.0.2.2:3000`, o host visto pelo emulador Android) |
| `GOOGLE_SERVICES_JSON` | Caminho do `google-services.json` (padrão `./google-services.json`) |
| `GOOGLE_SERVICE_INFO_PLIST` | Caminho do `GoogleService-Info.plist` (padrão `./GoogleService-Info.plist`) |
| `ANDROID_PACKAGE`, `IOS_BUNDLE_ID` | Identificadores do app (padrão `com.example.nivel`; troque antes de publicar) |

No Android, o canal `alerts` e a permissão do Android 13+ usam o
`expo-notifications`, que fica fora do build do iOS (`expo.autolinking` no
`package.json`) para não disputar as notificações com o Firebase. No iOS, a
permissão de push (`aps-environment`) entra quando existe o
`GoogleService-Info.plist`; o identificador do app também precisa ter Push
Notifications ativado na conta da Apple.

O Firebase é **opcional**: sem os arquivos, o app compila sem os plugins do
Firebase e só não recebe push. Os arquivos ficam fora do git.

## Rodar

O app usa módulos nativos (BLE, Firebase), então **não roda no Expo Go**.
É preciso um *development build*:

```bash
npm install
```

```bash
EXPO_PUBLIC_API_URL=https://api.seudominio.com.br npx expo run:android
```

No iOS, use `npx expo run:ios` (precisa de macOS e Xcode) ou o EAS Build.
O BLE só funciona em aparelho físico.

## Testes

```bash
npm run typecheck && npm test
```

- `test/client.test.ts`: cliente da API (refresh único em 401, perda de sessão, erros).
- `test/flow.test.ts`: onboarding contra um aparelho BLE simulado que segue o firmware.
- `test/native.test.ts`: permissões do Android, erros da busca BLE e notificações.
- `test/pairing.test.tsx`: assistente de pareamento na tela, com a internet caindo após o vínculo.
- `test/lib.test.ts`: formatação, gráfico e formulário de configuração.
- `test/app.test.tsx`: navegação real (expo-router) do login até a lista, com `fetch` simulado.

`npm run export:check` gera o bundle JS de Android e iOS sem precisar de SDK nativo.

Os tipos de `src/contracts/` são gerados a partir dos JSON Schemas pelo
backend (`cd ../backend && npm run gen:types`). Não edite à mão.

## Pendências

- Nada foi testado com o aparelho real nem em celular (só testes e bundle).
- Abrir a caixa certa ao tocar numa notificação (hoje só abre o app; com o
  app aberto, a notificação atualiza os dados).
- Ícone de notificação Android e ícones/splash definitivos.
- Recuperação de senha (depende do backend).
