# Firmware — ESP32-C3

ESP-IDF **v5.5.x**. Alvo: `ESP32-C3-WROOM-02-N4` (4 MB de flash).
Arquitetura, modos de boot, botão/LED e OTA: [`docs/architecture.md`](../docs/architecture.md).

## Pinos (contrato com o hardware — não alterar sem validar)

| GPIO | Função |
|---|---|
| 4 | UART1 RX ← TX do A02YYUW (9600 8N1) |
| 5 | UART1 TX → RX do A02YYUW (seleção de modo / gatilho) |
| 3 | Botão da tampa (pull-up externo 10 kΩ, ativo em LOW, acorda do Deep Sleep) |
| 6 | LED de status |
| 18/19 | USB Serial/JTAG (console e gravação) |
| 2, 8, 9 | Strapping — não usar |

## Compilar e gravar

```bash
idf.py build
```

```bash
idf.py -p /dev/ttyACM0 flash monitor
```

Opções em `idf.py menuconfig` → **Monitor de Nivel**.

A tabela de partições fica em `0x10000`. Uma placa gravada com uma versão
anterior deste firmware (tabela em `0x8000`) precisa de `idf.py erase-flash`
antes, o que também apaga o PoP e a chave de fábrica.

### Dados de fábrica (`fctry`)

Cada aparelho precisa do PoP da etiqueta e da `claim_key`, a chave que prova ao
servidor que ele é ele mesmo. O backend gera os dois, registra a chave e
escreve o CSV (rode em `software/backend`):

```bash
npm run device:register -- esp32c3_a0b1c2d3e4f5 --out fctry.csv
```

Depois, com o ambiente do ESP-IDF ativo, gere a imagem e grave só essa partição:

```bash
python $IDF_PATH/components/nvs_flash/nvs_partition_generator/nvs_partition_gen.py generate fctry.csv fctry.bin 0x10000
```

```bash
esptool.py -p /dev/ttyACM0 write_flash 0x3F0000 fctry.bin
```

O `device_id` é `esp32c3_` seguido do MAC (`esptool.py -p /dev/ttyACM0 read_mac`).
`fctry.csv` e `fctry.bin` contêm segredos: apague-os depois de gravar.

Numa **placa de desenvolvimento** sem esses dados, o firmware gera os dois no
primeiro boot e mostra no console o comando que registra a chave
(`npm run device:register -- <device_id> --key <hex>`). Sem o registro, o
vínculo falha com `DEVICE_NOT_VERIFIED`.

### Build assinado (produção)

```bash
tools/build_signed.sh /caminho/seguro/nivel_signing_key.pem
```

Compila com `sdkconfig.signed` em `build-signed/` e gera
`build-signed/monitor_nivel-signed.bin`. Essa imagem é a que vai para a
fábrica e para o OTA: um aparelho com firmware assinado só aceita
atualização assinada pela mesma chave. A chave fica fora do repositório
(`*.pem` está no `.gitignore`). Detalhes em `docs/architecture.md` (OTA).
Guarde também o `monitor_nivel.elf` de cada versão: é ele que decodifica os
coredumps.

## Primeiros testes com a placa

### 1. Bancada (só sensor)
Ative *Desenvolvimento → Modo bancada*. O aparelho só mede e imprime:

```text
I (5120) measure: bruto (mm): 812 813 811 812 814 812 812 813 811 812 812 813 812 812 811
I (5123) measure: dist=812.4 filt=812.6 mm sd=1.9 used=9/15 nivel=23.4% ev=0x0
W (10345) measure: sensor_status=SENSOR_TIMEOUT mediana=0.0 mm frames=0 ck_err=0 bytes=0
```

Roteiro:
1. Meça os 5 pontos (0/25/50/75/100 %) com régua e compare com `filt`.
   A calibração padrão é vazio = 1000 mm e cheio = 200 mm; no modo
   bancada vale a gravada na NVS (ou a padrão).
2. Agite a água e observe `sd`, `used` e a estabilidade de `filt`.
3. Desconecte o cabo do sensor: deve aparecer `SENSOR_TIMEOUT`, nunca `nivel=0%`.
4. Teste o sensor a menos de 3 cm da água e sem alvo, e anote o que o
   A02YYUW envia na linha `bruto` (questão aberta em `docs/architecture.md`).
5. Aponte o sensor para além do fundo calibrado: deve aparecer
   `OUT_OF_RANGE`, nunca `nivel=0%`.

### 2. Pareamento BLE
Desative o modo bancada. Sem Wi-Fi configurado, o aparelho entra em
pareamento e anuncia `NIVEL-XXXX`. O PoP aparece no console na primeira
vez (`PoP de fabrica ausente; gerado para desenvolvimento: ...`). Antes do
app do Marco 5, dá para testar com o app **ESP BLE Provisioning** da
Espressif (Android/iOS), usando Security 2, usuário `wifiprov` e o PoP.
Os endpoints customizados (`calib`, `claim`, `status`) precisam do nosso app
ou de um script.

Para testar a recuperação BLE sem esperar 30 min, reduza
*Minutos sem Wi-Fi ate abrir o BLE de recuperacao* no `menuconfig` e
desligue o roteador (ou troque a senha dele).

### 3. MQTT sem backend
Em *Desenvolvimento*, preencha *URI MQTT de desenvolvimento* (ex.:
`mqtts://seu-broker:8883`) e a senha. O aparelho usa `device_id` como
usuário e dispensa o claim. O broker precisa de um certificado de CA
pública (ex.: Let's Encrypt), pois o firmware valida com o bundle de CAs
do ESP-IDF. Tópicos em [`docs/mqtt_topics.md`](../docs/mqtt_topics.md).

## Testes em host

```bash
cmake -S test/host -B ../build/host-tests && cmake --build ../build/host-tests
```

```bash
ctest --test-dir ../build/host-tests --output-on-failure
```

Rodam com AddressSanitizer/UBSan e `-Werror`. O cJSON usado nos testes
(`test/host/third_party/cjson`) é a mesma versão embutida no ESP-IDF.
