# Arquitetura — Monitor de Nível V0

Documento vivo. Registra as decisões de stack, as divergências em relação à
especificação original (`software_monitor_nivel_v0.md`) e as questões em aberto.

## 1. Decisões

| # | Tema | Decisão | Status |
|---|------|---------|--------|
| D1 | Alimentação | Fonte ligada na tomada (5 V). Wi-Fi e MQTT ficam conectados; Deep Sleep só no "desligar" pelo botão. | **Decidido** |
| D2 | Ciclo | Mede localmente com mais frequência (30–60 s) e transmite a cada 5–15 min ou na hora, em evento crítico. | **Decidido** |
| D3 | App mobile | React Native (TypeScript) com Expo SDK 58 (*development build*, não Expo Go) e expo-router. Ver seção 7. | **Decidido** |
| D4 | Infra | VPS própria, serviços em Docker Compose. | **Decidido** |
| D5 | Idioma | Código e identificadores em inglês; docs, app e mensagens em pt-BR. | **Decidido** |
| D6 | Firmware | ESP-IDF **v5.5.x** puro (CMake/`idf.py`), sem PlatformIO. | Proposto |
| D7 | Telemetria | MQTT 3.1.1/5 sobre TLS (porta 8883). Dá canal de volta (config/OTA) e *Last Will* para detectar queda de energia em ~1–2 min. | Proposto |
| D8 | Backend | Node.js 22 + TypeScript (Fastify 5, `pg` com SQL puro), PostgreSQL 16 + TimescaleDB, Mosquitto 2 com plugin *dynamic security* administrado pelo backend. Tipos gerados dos JSON Schemas. Ver seção 5. | Implementado |
| D9 | Provisionamento BLE | Componente oficial de provisionamento do ESP-IDF com **Security 2** (SRP6a + PoP na etiqueta) e endpoints customizados. Ver `ble_protocol.md`. | Proposto |
| D10 | Push | FCM para Android e iOS (APNs via FCM). | Proposto |
| D11 | Filtro temporal | Kalman 1D (aceita `dt` variável e usa a variância da rajada); EMA disponível como alternativa. | Proposto |

## 2. Visão geral

```text
 A02YYUW --UART--> ESP32-C3 --MQTT/TLS--> Mosquitto --> backend (Fastify) --> PostgreSQL/Timescale
                     ^   |                                   |  ^
                 BLE |   +--HTTPS (claim, OTA)---------------+  | REST/JWT
                     |                                          |
                 App React Native <------------- FCM push ------+
```

### Fluxo de dados
1. O firmware mede a cada `measure_interval_s` (rajada de 15–21 amostras com
   o rádio ocioso), aplica o pipeline e avalia eventos críticos localmente.
2. Transmite em `report_interval_s` ou imediatamente em evento crítico.
3. O backend valida o schema, **recalcula `level_pct` a partir de
   `distance_mm`** com a calibração vigente (fonte da verdade) e grava.
4. O motor de alertas roda a cada mensagem; um job roda a detecção de
   offline (reforçada pelo *Last Will* do MQTT).
5. Mudanças de configuração feitas no app são publicadas como mensagem
   retida em `v1/devices/{id}/config`; o dispositivo aplica e confirma.

## 3. Firmware

### Camadas (`/firmware`)
| Componente | Conteúdo | Depende de hardware? |
|---|---|---|
| `components/signal_processing` | Rajada (faixa → mediana → outliers → média aparada), Kalman/EMA, nível %, volume, eventos locais | **Não** (C99, testado em host) |
| `components/app_core` | Máquina de estados do botão, agendador de envio (banda morta/heartbeat), backoff, JSON da telemetria, parser da config remota, semver, estado do pareamento (`prov_fsm`) | **Não** (testado em host) |
| `components/a02yyuw` | Parser do frame (portátil) + driver UART ESP-IDF | Só o driver |
| `components/board_io` | LED (padrões por `esp_timer`) e leitura do botão | Sim |
| `components/storage` | NVS: config, credenciais, modo de boot, PoP e chave da prova de posse (`fctry`) | Sim |
| `components/connectivity` | Wi-Fi + SNTP com backoff, MQTT/TLS com LWT, claim HTTPS | Sim |
| `components/ota` | OTA HTTPS com SHA-256 e watchdog de rollback | Sim |
| `components/provisioning` | BLE Security 2 + endpoints `dev-info`/`calib`/`claim`/`status`/`wifi-reset` | Sim |
| `main` | Escolha do modo de boot, laço da aplicação, medição, modo bancada | Sim |

O núcleo portátil é o que será reaproveitado na Linha Pro (STM32WL).

### Pipeline da rajada
1. Descarta amostras fora de `[30, 4500] mm`.
2. Se sobram menos de `min_valid_samples` (9): classifica a falha e **não**
   calcula nível (`CHECKSUM_ERROR` > `OUT_OF_RANGE` > `SENSOR_TIMEOUT`).
3. Mediana → descarta `|x − mediana| > 80 mm` (reflexões, eco na boia).
   Se sobrarem menos de 9 amostras ou menos de 60 % das que estão na faixa,
   a rajada está dividida entre ecos: `OUT_OF_RANGE`, nunca a média deles.
4. Média aparada (20 % de cada ponta) e desvio padrão.
5. Distância além de `d_empty_mm` + margem (o maior entre 50 mm e 5 %) não é
   caixa vazia, e sim eco falso ou calibração errada: `OUT_OF_RANGE`, e a
   leitura não entra no filtro. O backend aplica a mesma regra.
6. Kalman 1D entre rajadas com `R = σ²/n` e reinício por salto confirmado
   (2 leituras > 60 mm da estimativa e a até 60 mm uma da outra), para não
   atrasar o enchimento. Depois de mais de 3 intervalos de medição sem leitura
   aceita, recomeça na leitura atual em vez de repetir a antiga.

Simulação em host (água agitada ±25 mm, 15 % de picos): pior erro de 9,2 mm
em 500 rajadas.

### Partições (4 MB)
| Nome | Offset | Tamanho | Uso |
|---|---|---|---|
| (tabela) | 0x10000 | 4 KB | `CONFIG_PARTITION_TABLE_OFFSET`; antes dela, 64 KB para o bootloader |
| nvs | 0x11000 | 24 KB | Wi-Fi, calibração, credenciais |
| otadata | 0x17000 | 8 KB | Seleção da imagem OTA |
| phy_init | 0x19000 | 4 KB | |
| nvs_keys | 0x1A000 | 4 KB | Reserva para a criptografia da NVS (não usada) |
| ota_0 / ota_1 | 0x20000 / 0x200000 | 1,875 MB cada | Imagens A/B com rollback |
| coredump | 0x3E0000 | 64 KB | Crash dump enviado à nuvem no boot seguinte |
| fctry | 0x3F0000 | 64 KB | Dados de fábrica (PoP do BLE, chave da prova de posse) |

A tabela não fica no 0x8000 padrão porque, com Secure Boot e criptografia de
flash, o bootloader não cabe em 32 KB. Mudar isso em campo exigiria regravar
pela USB, então o espaço foi reservado antes do primeiro lote.

Sem partição `factory`. A imagem só é confirmada
(`esp_ota_mark_app_valid_cancel_rollback`) depois de conectar ao broker;
se falhar, o bootloader volta para a anterior.

### Memória
Desligar o BLE com `esp_bt_mem_release()` é **irreversível até o reboot**.
Por isso, entrar em pareamento (botão 3 s) grava uma flag e **reinicia** o
aparelho direto no modo de provisionamento; ao terminar, reinicia de novo
em operação normal, sem BLE na RAM.

### Modos de boot
| Modo | Quando | O que roda |
|---|---|---|
| Bancada | `CONFIG_NIVEL_BENCH_MODE` | Só sensor + pipeline + console |
| Pareamento | Sem Wi-Fi/vínculo, botão 3 s ou reset de fábrica | BLE + Wi-Fi + medição contínua para o assistente |
| Recuperação | Configurado e sem Wi-Fi há 30 min (depois, a cada 50 min) | BLE por 10 min aceitando só Wi-Fi novo (sem calibração nem claim) |
| Normal | Configurado | Medição, MQTT, config remota, OTA |

Os modos com BLE e o normal nunca convivem: a troca é sempre por reboot,
com uma flag em NVS. Detalhes da recuperação em `ble_protocol.md`, seção 6.

### Laço da operação normal
Uma só task decide tudo; botão, MQTT e OTA só postam eventos numa fila.
A cada `measure_interval_s`: rajada do sensor → filtro → nível → eventos →
`report_decide` → publica ou guarda no buffer offline (48 leituras). Como a
publicação acontece **depois** da rajada, na mesma task, o firmware nunca
transmite telemetria durante a leitura. Beacons e keepalive do Wi-Fi
continuam (o rádio fica em modem sleep); o filtro Pi do hardware e o
contador de erros de checksum na telemetria vão mostrar se isso basta.

### Botão e LED
| Botão (segurar) | LED enquanto segura | Ao soltar |
|---|---|---|
| < 3 s | — | Mede agora |
| 3–5 s | Pisca 2 Hz | Reinicia em pareamento BLE |
| 5–10 s | Apagado | Publica `shutdown` e entra em Deep Sleep |
| ≥ 10 s | Aceso fixo | Reset de fábrica (apaga Wi-Fi, vínculo e config; mantém o PoP e a chave) |

| Estado | LED |
|---|---|
| Boot | 3 piscadas rápidas |
| Normal | Pulso curto a cada 5 s |
| Pareamento ou recuperação | 2 Hz |
| Erro (sensor, Wi-Fi > 60 s, nuvem > 120 s) | Piscada dupla lenta |
| OTA baixando | Cintilação rápida |
| Deep Sleep | Apagado |

### OTA
1. A cada 24 h (a primeira entre 10 e 40 min após o boot, para espalhar a
   carga) ou com o comando `ota_check`.
2. `GET /v1/device-api/firmware/latest` → se a versão for maior, baixa por
   HTTPS, calcula o SHA-256 durante o download e confere com o valor
   anunciado; `esp_ota_end` valida a imagem.
3. Reinicia; a imagem nova só é confirmada quando conectar ao broker. Sem
   isso em 10 min, volta para a anterior.
4. A mesma versão é instalada no máximo 3 vezes (contador na NVS). Depois
   disso o aparelho a recusa e espera outra; assim uma versão ruim não entra
   em ciclo de baixar, falhar e voltar.

**Assinatura (perfil de produção).** `sdkconfig.signed` liga *signed apps*
sem Secure Boot em hardware: RSA-3072 no formato do Secure Boot V2, sem
queimar eFuses. O `esp_ota_end` só aceita uma imagem assinada pela **mesma
chave** que assinou a imagem em execução, então a de fábrica também tem de
ser assinada. A assinatura é um passo separado (`tools/build_signed.sh`,
com `espsecure`), para a chave privada ficar fora do CI. O
`firmware:publish` do backend confere a assinatura e, com a chave pública
de produção, recusa imagem sem assinatura ou de outra chave (publicá-la
faria todos os aparelhos baixarem e rejeitarem a atualização).

O que isso protege: um servidor de OTA comprometido (ou TLS interceptado)
não consegue instalar firmware. O que não protege: quem tem a placa na mão
pode regravar tudo pela USB. Para isso existem Secure Boot V2 + Flash
Encryption em hardware, que queimam eFuses de forma irreversível; ficam
para quando houver placa para testar o processo de fábrica.

O build de desenvolvimento (`sdkconfig.defaults`) continua sem assinatura:
aceita OTA de qualquer imagem válida, inclusive uma assinada. Depois de
receber uma assinada, o aparelho passa a exigir a assinatura.

### Coredump
Um crash grava o coredump na partição `coredump` (64 KiB, formato ELF). No
boot seguinte, depois de conectar ao broker, o firmware envia a partição
bruta para `POST /v1/device-api/coredump`, com um resumo (tarefa, PC,
`mcause`, motivo do pânico) no cabeçalho `X-Crash-Summary`, e apaga a
partição quando o servidor aceita. É uma tentativa por boot, nunca junto
com o OTA. O backend guarda os 5 mais recentes de cada aparelho
(`GET /v1/admin/devices/{id}/coredumps`). Para decodificar, guarde o
`monitor_nivel.elf` de cada versão publicada (o CI o anexa ao artefato):

```bash
esp-coredump info_corefile --core-format raw -c coredump.bin monitor_nivel.elf
```

## 4. Pendências do firmware

| Item | Situação |
|---|---|
| Testes em hardware | Nada foi gravado em placa. O QEMU do C3 não emula o ADC que o Wi-Fi calibra no boot, então só há testes em host e build. |
| Chave de assinatura de produção | Perfil e ferramentas prontos (ver "OTA"). Falta gerar a chave, guardá-la com backup fora do repositório e decidir quem assina as releases. Perder a chave = aparelhos assinados nunca mais aceitam OTA. |
| Secure Boot V2 + Flash Encryption | Não ativado (queima eFuses); o espaço na flash já está reservado. Avaliar com placa, junto do processo de fábrica. |
| Rollback × roteador desligado | Se o Wi-Fi estiver fora do ar justo após um OTA, a imagem volta para a anterior (o servidor oferece de novo depois, até 3 instalações da mesma versão). Aceitável na V0. |
| Recuperação BLE perde o buffer offline | Ao abrir a janela o aparelho reinicia e perde as leituras ainda não enviadas (até 48). Aceitável: ele já estava sem Wi-Fi há 30 min. |

## 5. Backend

### Componentes (`/software/backend`)

| Pasta | Papel |
|---|---|
| `src/domain` | Funções puras: nível/volume (porta de `sp_level.c`, mesmos casos de teste), **motor de alertas**, semver, validação dos contratos (Ajv com os JSON Schemas de `/contracts`), leitura do `esp_app_desc` do `.bin`. |
| `src/services` | Regras com banco: contas e sessões, vínculo, config, comandos, histórico, ingestão MQTT, OTA. |
| `src/broker` | Porta `BrokerPort` (memória nos testes, mqtt.js em produção) e administração do dynsec. |
| `src/push` | `PushSender`: FCM (firebase-admin) em produção, log em desenvolvimento. |
| `src/routes` | HTTP (Fastify), conforme `contracts/openapi.yaml`. |
| `src/cli` | `mqtt-init` (cria o `dynamic-security.json` inicial), `publish-firmware`, `withdraw-firmware`, `register-device` e `release-device`. |
| `deploy/` | Docker Compose da VPS: TimescaleDB, Mosquitto (TLS 8883), API, Caddy (HTTPS automático). |

Um único processo (HTTP + ponte MQTT + job a cada 60 s: offline e reenvio de config). Para
mais de uma instância, o job e a assinatura MQTT precisariam de *leader
election* ou *shared subscriptions*; não é necessário na V0.

### Autenticação
- **App**: access token JWT (15 min) + refresh token opaco (60 dias,
  guardado como SHA-256) com **rotação**; reuso de um refresh já usado
  revoga todas as sessões do usuário. Senhas com scrypt. Rate limit por IP
  nas rotas públicas.
- **Dispositivo**: no vínculo, o backend gera `device_secret` (256 bits,
  guardado como SHA-256) e cria no Mosquitto um cliente com
  `username = client id = device_id` e um papel próprio `device-{id}`.
  O mesmo segredo autentica o OTA por HTTP Basic.
- **ACL por papel próprio**: o dynsec do Mosquitto 2.0.x **não** substitui
  `%u`/`%c` nas ACLs (verificado com 2.0.18 no teste ponta a ponta), então
  cada aparelho tem um papel com seus 6 tópicos literais. O teste
  `mosquitto.e2e.test.ts` confirma que um aparelho não assina nem publica
  em tópicos de outro.
- **Conta do backend no broker**: nasce pronta no `dynamic-security.json`
  gerado por `mqtt-init`. Em execução o backend não altera o próprio papel:
  no 2.0.18, mudar um papel do cliente que envia o comando o desconecta no
  meio da operação e o broker deixa de aceitar conexões.

### Vínculo (claim)
1. App: `POST /v1/devices/claim-tokens` → token de 15 min, uso único
   (guardado como SHA-256).
2. Firmware (após o Wi-Fi): `POST /v1/device-api/claim`. Numa transação:
   consome o token, cria/atualiza o dispositivo, cria a config padrão e a
   credencial MQTT. Se o broker falhar, nada é gravado e o token continua
   válido para o firmware tentar de novo.
3. O pedido leva a **prova de posse**: HMAC-SHA256 do `device_id` e do token
   com a chave de 32 bytes gravada de fábrica no aparelho (`fctry`) e
   registrada no backend (`device_identities`). O MAC é público e não basta.
   Aparelho não registrado e prova errada respondem igual (403).
4. Um aparelho vinculado a outra conta **nunca** é transferido (409), nem com
   prova válida: o dono atual desvincula no app, o que apaga o histórico. Se
   ele não puder (imóvel vendido, conta perdida), o suporte usa
   `npm run device:release`.
5. O mesmo aparelho pode repetir o pedido com o mesmo token se a resposta se
   perder; recebe um segredo novo e o histórico fica.

**Por que HMAC e não a chave no pedido:** o `api_base` pode ser trocado por
quem tem o PoP da etiqueta. Um servidor falso receberia só uma prova de um
token, não a chave. O custo é o backend guardar a chave em claro: vazamento do
banco expõe as chaves, mas não permite tomar aparelhos já vinculados.

**Fábrica:** `npm run device:register -- <device_id> --out fctry.csv` gera
chave e PoP, registra a chave e grava a entrada do `nvs_partition_gen.py`.
Numa placa de desenvolvimento, o firmware gera a chave, mostra no console, e
ela é registrada com `--key`.

### Ingestão
- `device_id` do payload deve ser igual ao do tópico; só aparelhos
  vinculados; mensagens do mesmo aparelho são processadas em ordem.
- `timestamp` nulo ou mais de 5 min no futuro → hora de recebimento (o
  original fica em `extra.device_timestamp`).
- O nível é **recalculado** de `distance_mm` com a calibração do backend;
  o valor do aparelho fica em `device_level_pct`.
- Reentregas QoS 1 são descartadas pelo índice único
  `(device_id, ts, boot_count, seq)` e não disparam alerta de novo.
- Leituras fora de ordem entram no histórico mas não reavaliam alertas nem
  sobrescrevem a "última leitura". As do buffer offline chegam em ordem e
  seguem a regra de leitura velha (ver "Alertas").
- A mensagem só é confirmada ao broker (PUBACK) depois de gravada. Se o banco
  estiver fora do ar, o backend refaz a conexão até conseguir, e as mensagens
  esperam na sessão persistente (até 10 mil). Mensagem defeituosa é
  registrada no log e confirmada, para não travar a fila. Por isso há duas
  conexões MQTT: uma só para receber e outra para publicar e administrar.
- Status retido recebido quando o backend (re)assina atualiza o estado da
  conexão, mas não conta como "visto agora".

### Alertas
Motor em funções puras (`src/domain/alerts.ts`); o estado por aparelho fica
em `alert_state` (jsonb, lido com `FOR UPDATE`). Os alertas são gravados na
transação da leitura e o push é enviado depois do COMMIT; tokens que o FCM
declara inválidos são apagados.

| Alerta | Regra |
|---|---|
| `LOW_LEVEL` | nível ≤ limite; rearma só em nível ≥ limite + histerese; no máximo 1 por hora. Dentro desse intervalo o alerta fica pendente e sai na primeira leitura baixa depois dele. |
| `SENSOR_FAILURE` | 3 leituras não-OK seguidas; 1 por episódio. Falha **nunca** vira nível 0 %. |
| `ABNORMAL_DROP` | *Alerta de queda anormal de nível*: na janela noturna, no fuso do usuário (pode cruzar a meia-noite), pico da noite − nível atual ≥ limiar (padrão 6 pontos) **sustentado por 30 min**; 1 por noite; leituras não-OK ignoradas. Uma descarga que a boia repõe em minutos não dispara. |
| `DEVICE_OFFLINE` | sem mensagens há mais de 60 min (job), exceto se o aparelho foi desligado pelo botão; o *Last Will* só atualiza o estado na tela. 1 por episódio. |
| `DEVICE_BACK_ONLINE` | primeira mensagem depois de um `DEVICE_OFFLINE`. |

**Leitura velha** (mais de 15 min, vinda do buffer offline): atualiza o
estado, mas nível baixo e falha de sensor só alertam quando uma leitura atual
confirmar. A queda noturna alerta mesmo atrasada, registrada com o horário da
leitura.

Regra de UX: o texto fala em "queda anormal de nível" e "consumo fora do
padrão" e não promete detectar vazamento (com a boia aberta, a reposição
mascara vazamentos pequenos).

### Configuração e comandos
- `PUT /config` usa concorrência otimista: o corpo traz a `config_version`
  lida; se outro aparelho salvou antes, responde 409. O backend grava
  versão + 1 e publica **retido** em `v1/devices/{id}/config`. O ack do
  firmware (`config/ack`) é registrado e exibido no app
  (`config_acked_version`, `config_error`). Se o broker falhar na
  publicação, `published_version` fica para trás e o job de 60 s reenvia.
- `POST /commands` (`reboot`, `measure_now`, `ota_check`) responde 409 se o
  aparelho estiver offline: sem sessão persistente o comando se perderia,
  ou chegaria horas depois.

### OTA
`npm run firmware:publish -- monitor_nivel.bin [stable|beta]` lê a versão
de dentro do binário (`esp_app_desc`), recusa projeto errado ou imagem
maior que a partição, copia como `monitor_nivel-<versão>.bin` e registra
SHA-256 e tamanho. O canal beta recebe também releases estáveis mais
novas. O Caddy serve os binários com cache imutável.

`npm run firmware:withdraw -- <versão> <canal>` retira uma versão ruim: ela
deixa de ser oferecida e o número não pode ser reutilizado. Aparelhos que já
a instalaram ficam nela até sair uma versão maior. Não há rota HTTP para
publicar: o `ADMIN_TOKEN` só dá acesso aos coredumps.

## 6. Pendências do backend

| Item | Situação |
|---|---|
| Deploy real na VPS | Compose, `mosquitto.conf` (validado com TLS localmente) e Caddyfile prontos; não foram executados com Docker (sem daemon no ambiente de desenvolvimento). |
| Renovação do certificado MQTT | O entrypoint do Mosquitto copia o certificado do Caddy e reinicia o broker quando ele muda (verifica a cada 10 s, junto com a saúde do processo); os aparelhos reconectam com backoff. |
| Recuperação de senha / verificação de e-mail | Não implementado (precisa de provedor de e-mail). |
| Exclusão de conta (LGPD) | Não implementado. |
| Agregados contínuos do Timescale | Adiados: com compressão, o volume da V0 não exige. A consulta usa `date_bin` no fuso do usuário. |
| Comandos com confirmação na API | O ack do firmware só vai para o log; o app ainda não vê o resultado. |
| Várias instâncias do backend | Fora do escopo da V0 (ver "Componentes"). |

## 7. App mobile

Código em `/software/mobile`. Detalhes de uso em `software/mobile/README.md`.

| Camada | Escolha |
|---|---|
| Base | Expo SDK 58, React Native 0.88, expo-router (rotas tipadas, grupos protegidos por sessão) |
| Dados | Cliente HTTP próprio, tipado pelo OpenAPI, com TanStack Query para cache e atualização |
| Sessão | Tokens no `expo-secure-store`; em 401 faz um único refresh por vez e, se ele falhar, volta ao login |
| BLE | `@orbital-systems/react-native-esp-idf-provisioning` (libs oficiais da Espressif), Security 2 |
| Push | `@react-native-firebase/messaging`, opcional na compilação (sem os arquivos do Firebase o app compila sem push) |
| Gráfico | SVG próprio (`react-native-svg`): linha da média com faixa mín–máx e quebra onde não há dados |

O onboarding é uma função pura (`src/lib/onboarding/flow.ts`) sobre uma
interface mínima do aparelho (`sendData`, `scanWifiList`, `provision`).
Assim ele é testado contra um simulador que segue o firmware. Decisões:

- O token de claim é pedido logo antes do envio. Se o firmware responder
  `CLAIM_REJECTED`, o app tenta mais uma vez com um token novo, porque o
  token pode ter expirado enquanto o usuário digitava a senha.
- A calibração é enviada ao aparelho por BLE (vale já na primeira leitura)
  e depois gravada no backend com `PUT /config`, que prevalece.
- O `api_base` só é enviado ao aparelho se for `https://`. Em
  desenvolvimento (`http://`) o firmware usa o padrão gravado nele.
- Textos do alerta de anomalia seguem a regra de produto: "queda anormal de
  nível", sem prometer detectar microvazamentos.

### Pendências do app

| Item | Situação |
|---|---|
| Teste em celular e com a placa | Não feito. Validado com testes (cliente, onboarding simulado, navegação), typecheck, bundle Android/iOS e `expo prebuild` Android. |
| Tocar na notificação abre a caixa | Não implementado; com o app aberto, a notificação só atualiza os dados. |
| Ícones, splash e ícone de notificação | Provisórios (template do Expo). |
| Publicação nas lojas (EAS, bundle id, contas) | Não feito. |

## 8. Questões técnicas abertas

### 8.1 Deriva térmica × alerta de queda anormal
A velocidade do som varia ≈ 0,18 %/°C. Se o sensor não compensar
internamente, o resfriamento noturno **aumenta** a distância medida, o que
parece uma queda de nível justamente na janela do alerta:

| Distância até a água | ΔT | Erro de distância | Erro de nível (caixa com 800 mm úteis) |
|---|---|---|---|
| 900 mm | 10 °C | ~16 mm | ~2 % |
| 900 mm | 25 °C | ~41 mm | ~5 % |

Enquanto não houver validação de bancada (câmara/estufa ou caixa real com
termômetro):
- a queda brusca local fica **desativada** (`rapid_drop_threshold_pct = 0`);
- o alerta noturno no backend exige que a queda em relação ao pico da noite
  se **sustente por 30 min**, e não só a diferença entre dois pontos; o
  limiar padrão (6 pontos) fica acima do erro de ~2 % de uma variação de
  10 °C;
- a telemetria traz `chip_temp_c`, a temperatura interna do ESP32-C3. Ela
  fica alguns graus acima do ar com o Wi-Fi ligado e acompanha o ambiente
  com atraso, mas basta para ver se as quedas noturnas acompanham o
  resfriamento.

### 8.2 Modo de saída do A02YYUW
O pino RX do sensor (nosso GPIO5) define processado × tempo real, e há uma
variante "UART controlled". O driver suporta os três modos; o padrão é
**processado** (TX em repouso alto). Confirmar com o lote recebido.

### 8.3 Retorno do sensor sem eco / abaixo da zona cega
Ainda não se sabe o que o A02YYUW envia sem eco (0? 0xFFFF? nada?). Hoje
qualquer valor fora de `[30, 4500]` é tratado como fora de faixa. Validar
em bancada.

## 9. Divergências em relação à especificação original

| Item da spec | Mudança | Motivo |
|---|---|---|
| `device_id` = `esp32c3_` + 3 bytes | MAC completo (12 hex) | Evitar colisão com milhares de aparelhos. |
| — | `sensor_status` = `OUT_OF_RANGE` também quando a calibração gravada é inválida | Nunca publicar nível calculado com calibração errada. |
| `OUT_OF_RANGE` só fora de 30 a 4500 mm | Também além do fundo da caixa mais a margem, e em rajada dividida entre ecos | Eco falso não pode virar "0 %, OK" nem alerta de caixa vazia. |
| `d_empty_mm > d_full_mm` | Altura útil mínima de 100 mm; limite + histerese de no máximo 95 % | Com poucos mm úteis o erro do sensor domina; com soma maior o alerta quase nunca rearma. |
| `level_pct` sempre número | `null` (e `distance_mm` `null`) quando `sensor_status != OK` | Nunca representar falha como 0 %. |
| Payload mínimo | Campos opcionais: `event`, `seq`, `boot_count`, `reset_reason`, `uptime_s`, `free_heap`, `valid_samples`, `stddev_mm` | Diagnóstico em campo e soak test. |
| `timestamp` obrigatório numérico | Pode ser `null` antes do SNTP; backend usa `received_at` | Não descartar leitura por falta de relógio. |
| Status de onboarding por notificação GATT | Consultado (polling) via endpoint | O provisionamento oficial do ESP-IDF é requisição/resposta. |
| App escolhe rede Wi-Fi | Lista vem do **scan do ESP** via BLE | O iOS não permite listar redes; também esconde redes 5 GHz. |
| Sem canal backend → dispositivo | Tópicos `config` (retido) e `cmd` | Calibração/limiares editados no app e disparo de OTA. |
| — | Evento `shutdown` antes do Deep Sleep | Diferenciar "desligado pelo usuário" de queda de energia. |
| — | Reset de fábrica (botão 10 s) | Trocar de dono / limpar credenciais. |
| — | BLE de recuperação automático após N min sem Wi-Fi (só troca de credenciais, com PoP) | Troca de senha do roteador sem subir no telhado. |

## 10. Custos e volume de dados
1000 dispositivos enviando a cada 5 min = 288 mil linhas/dia (~1 GB/mês sem
compressão). Mitigação:
- `report_deadband_pct` + `heartbeat_interval_s` (envia só se mudou);
- TimescaleDB (migração `002`, opcional): hypertable com compressão após
  7 dias e retenção de 400 dias do dado bruto. Agregados contínuos ficam
  para quando o volume pedir.
