# Estado do projeto

Atualizado em **28/12/2026**. Este é o resumo geral: onde cada parte está, o que foi decidido
e o que falta. Os detalhes ficam nos documentos de cada pasta. Ao terminar uma mudança que
altere o estado, uma decisão ou uma pendência, atualize este arquivo no mesmo PR.

**Resumo:** projeto e código estão prontos para o primeiro protótipo. Nenhuma placa foi
fabricada, nenhuma peça foi impressa, o sensor não foi comprado e nada foi testado em aparelho
real.

## Onde está cada parte

| Parte | Versão | Estado | Detalhes |
|---|---|---|---|
| Placa | Rev 1.5, 38 × 46,5 mm | Gerbers, BOM e CPL prontos; não fabricada | [`hardware/README.md`](../hardware/README.md) |
| Caixa e haste | v10, haste fixa, sensor por fora | STL e STEP prontos; não impressos | [`mechanical/README.md`](../mechanical/README.md) |
| Firmware | V0 | Compila e passa nos testes em computador; não rodou em placa | [`firmware/README.md`](../firmware/README.md) |
| Backend | V0 | Testado com Postgres e Mosquitto reais; sem deploy na VPS | [`software/backend/README.md`](../software/backend/README.md) |
| App | V0 | Testes e bundle passam; o app nativo nunca foi compilado | [`software/mobile/README.md`](../software/mobile/README.md) |
| Marca | Trest | Logo em SVG | [`marca/trest-logo.svg`](../marca/trest-logo.svg) |

## Próxima decisão: confirmar a compra do sensor

A caixa v10 foi desenhada para o `A02YYUW`, com carcaça, pelas medidas do desenho de um anúncio que
está em avaliação. A compra não foi confirmada, e o modo de saída (automático ou por comando) também
não; o modo não muda a caixa. As peças 01 e 02 esperam o sensor em mãos, conferido no gabarito G2.
O `A02YYU`, sem carcaça, ficou de lado: não foi encontrado em loja brasileira.

## Decisões

### Produto

- O aparelho fica na beirada da caixa d'água, preso entre a tampa e a borda, com o sensor por dentro.
- O encaixe deve servir ao maior número de marcas. O alvo são caixas redondas de polietileno de
  boca aberta, de 310 a 2.000 L.
- O alerta se chama "queda anormal de nível" e não promete detectar vazamento.
- Falha de leitura nunca aparece como 0 %.

### Placa

- A menor possível com 2 camadas e peças de um lado só. Usar os dois lados reduziria pouco e
  encareceria a montagem.
- Fonte de 5 a 12 V DC, porque a distância até a tomada varia. Acima de 5 m de cabo, usar 12 V.
- USB-C só para a primeira gravação, sem abertura na caixa.
- Botão e LED na própria placa, sem cabo até a tampa.

### Caixa e haste

- Haste **fixa**. A versão ajustável (v8) foi descartada; primeiro imprimir a fixa.
- Sensor com carcaça preso por fora, embaixo da caixa, que guarda só a placa.
- Fios em canal fechado dentro da haste.
- P4 fêmea no aparelho, com anel em volta do plugue da fonte, no lugar de prensa-cabo.
- Logo em baixo relevo, sem cor.
- A haste principal é para borda de 32 mm. Esse número é um palpite, por isso há outros seis tamanhos.

### Firmware, backend e app

- O vínculo exige prova de posse com uma chave de fábrica por aparelho. Um aparelho com dono só
  muda de conta se o dono o desvincular ou pelo suporte (`npm run device:release`).
- Toda placa precisa ser registrada (`npm run device:register`) antes do primeiro vínculo.
- Leitura além do fundo da caixa, ou rajada dividida entre dois ecos, é falha de leitura. A
  regra está no firmware e no backend, e os limites de calibração também no app: mudar todos juntos.
- Tabela de partições em `0x10000`. Placa gravada com versão anterior precisa de `erase-flash`.
- A mesma versão de OTA é instalada no máximo 3 vezes.
- As medidas aparecem em cm no app e em mm nos contratos.

As decisões técnicas completas estão em [`architecture.md`](architecture.md).

## Pendências

### Antes de fabricar a placa

- [ ] Comprar o sensor e conferir a ordem dos fios e a tensão do TX.
- [ ] Conferir o borne `C474892` com o footprint da placa.
- [ ] Conferir a altura do conector `C265102` (J2) no desenho da JST.
- [ ] Conferir as rotações das peças na prévia 3D da JLCPCB.

### Antes de imprimir a caixa

- [ ] Imprimir os gabaritos G1 (borda) e G3 (conector) e medir. O G2 confere o corpo e as abas do sensor.
- [ ] Escolher a haste e a borracha do pé pela largura medida.
- [ ] Conferir se o plugue do sensor passa pelo furo do fundo (10,8 × 8,8 mm).

### Testes em bancada e em campo

- [ ] Entrada da fonte: 5 V, 12 V e fios invertidos, com limite de corrente.
- [ ] Sensor real: valores sem eco e perto demais, e as margens do filtro (50 mm, 5 % e 60 %), que
      são estimativas.
- [ ] Umidade: a ficha do sensor pede até 80 %, sem condensação. É o maior risco dentro da caixa d'água.
- [ ] Wi-Fi com a caixa fechada: o plástico fica a menos de 1 mm da antena, e o sensor, cerca de 7 mm abaixo.
- [ ] Haste: 2 kg na ponta por 24 horas. O cálculo supõe a emenda perfeita.
- [ ] Vedação da caixa e do conector contra respingo.
- [ ] Pareamento, troca de Wi-Fi, OTA e recuperação com placa e celular reais.
- [ ] Efeito da temperatura na medida (veja `architecture.md`, seção 8.1).

### Software

- [ ] Firmware: religar o sensor travado pelo `GPIO10`. A placa já permite.
- [ ] Backend: deploy na VPS e escolha de um destino de backup fora dela.
- [ ] Backend: recuperação de senha, verificação de e-mail e exclusão de conta (LGPD).
- [ ] App: compilar o app nativo e testar em celular.
- [ ] App: abrir a caixa certa ao tocar na notificação; ícones definitivos; publicação nas lojas.
- [ ] Compartilhar uma caixa com a família. Exige mudança no backend.

## Histórico

| Data | O que entrou | PR |
|---|---|---|
| 16/12/2026 | Esquemático, software V0 e primeiro layout da placa | 1, 2, 3 |
| 27/12/2026 | CI, prova de posse, placa Rev 1.1, pareamento e regras contra falsa "caixa vazia" | 4 a 8 |
| 28/12/2026 | Placa Rev 1.5 | 9 |
| 28/12/2026 | Caixa e haste v9, logo e este documento | 10 |
| 28/12/2026 | Caixa e haste v10, para o sensor com carcaça | PRNUM |
