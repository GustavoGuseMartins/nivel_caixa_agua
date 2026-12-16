# Firmware — ESP32-C3

ESP-IDF **v5.5.x**. Alvo: `ESP32-C3-WROOM-02-N4` (4 MB de flash).

## Pinos (contrato com o hardware — não alterar sem validar)

| GPIO | Função |
|---|---|
| 4 | UART1 RX ← TX do A02YYUW (9600 8N1) |
| 5 | UART1 TX → RX do A02YYUW (seleção de modo / gatilho) |
| 3 | Botão da tampa (pull-up externo 10 kΩ, ativo em LOW, acorda do Deep Sleep) |
| 6 | LED de status |
| 18/19 | USB Serial/JTAG (console e gravação) |
| 2, 8, 9 | Strapping — não usar |

## Modo de bancada (Marco 2)

O `main` atual lê o sensor a cada 5 s e imprime no console:

```text
I (5123) bench: raw=812.4mm med=812.0mm sd=1.9mm used=9/15 filt=812.6mm nivel=23.4% ck_err=0
W (10345) bench: sensor_status=SENSOR_TIMEOUT frames=0 ck_err=0 bytes=0
```

Roteiro de validação em bancada:
1. Configure `D_vazio`/`D_cheio` em `idf.py menuconfig` → *Monitor de Nivel*.
2. Meça os 5 pontos (0/25/50/75/100 %) com régua e compare com `filt`.
3. Agite a água e observe `sd`, `used` e a estabilidade de `filt`.
4. Desconecte o cabo do sensor: deve aparecer `SENSOR_TIMEOUT`, nunca `nivel=0%`.
5. Teste o sensor muito próximo da água (< 3 cm) e sem alvo, e anote o que o
   A02YYUW envia nesses casos (questão aberta em `docs/architecture.md`).

## Testes em host

```bash
cmake -S test/host -B ../build/host-tests && cmake --build ../build/host-tests
```

```bash
ctest --test-dir ../build/host-tests --output-on-failure
```

Os testes rodam com AddressSanitizer/UBSan e `-Werror`.
