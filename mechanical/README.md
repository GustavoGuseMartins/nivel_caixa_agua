# Mecânica: caixa e haste impressas em 3D (v11)

O aparelho fica pendurado na borda da caixa d'água, por dentro, com a tampa fechada
por cima. A v11 tem **haste fixa**, feita para uma largura de borda. **Nada foi impresso
nem testado ainda.**

![Corte](docs/corte.jpg)

```text
mechanical/
├── stl/                  peças já viradas na posição de impressão
│   └── outras_larguras/  haste para bordas de 20, 24, 28, 36, 40 e 44 mm
├── step/                 as mesmas peças, para editar em CAD
├── fontes/               scripts CadQuery que geram tudo
└── docs/                 imagens
```

> **Sensor.** A v11 foi desenhada para o `A02YYUW`, com carcaça, pelas medidas do desenho de um
> anúncio. A compra ainda não foi confirmada. Confira o sensor recebido com o gabarito G2 antes de
> imprimir 01 e 02. Situação geral em [`docs/estado_do_projeto.md`](../docs/estado_do_projeto.md).

## O que mudou na v11

- O sensor com carcaça fica **dentro** da caixa. Por baixo aparecem só as duas faces que medem. Na v10
  ele ficava por fora.
- O conjunto mede 68 × 90 × 34,5 mm. O corpo tem 70 mm de largura; os ressaltos das abas do sensor
  chegam a 90 mm.
- O teto desce dos lados da placa, para não sobrar vão. O espaço do lado da haste guarda a sobra do cabo
  do sensor. O vão embaixo da antena é proposital, por causa do Wi-Fi, e aceita um sachê de sílica.
- A ponta da haste ficou 6 mm mais curta. **Não misture hastes e caixas de versões diferentes.**
- Os gabaritos G1, G2 e G3 não mudaram.

![Por baixo](docs/por_baixo.jpg)

## Gerar as peças

Os STL e STEP desta pasta já estão prontos. Para mudar uma medida:

```bash
pip install cadquery shapely
```

```bash
python3 mechanical/fontes/gerar_pecas.py
```

A saída vai para `build/mechanical/` (ou para a pasta em `SAIDA`), fora do git. No fim, o
script confere a sobreposição, em mm³, entre a caixa, a haste, o sensor e a placa em
`hardware/docs/monitor_nivel_v0_placa.step`. Só a junta deve dar um valor alto: é o aperto dela.
O jack encosta na haste em 0,28 mm³.

| Arquivo | Conteúdo |
|---|---|
| `fontes/haste.py` | haste e canal dos fios. `LB` é a largura da borda (variável `BORDA`) |
| `fontes/gerar_pecas.py` | todas as peças, os gabaritos e as conferências |
| `fontes/resistencia.py` | cálculo de resistência da haste por elementos finitos |
| `fontes/fatiar.sh` | tempo e peso de cada peça no PrusaSlicer 2.7.2 |

Versões usadas: Python 3.13, cadquery 2.8.0, shapely 2.2.0, gmsh 5.0.0, scikit-fem 13.0.0,
scipy 1.18.1 e numpy 2.5.5.

O texto "12 V" usa a fonte Inter Bold (variável `FONTE`); sem ela, sai com a fonte padrão.

O cálculo de resistência pede também `pip install gmsh scikit-fem` e a biblioteca de sistema
`libGLU`. Os argumentos são o modo, a massa da caixa em kg, o tamanho da malha em mm e as cargas na ponta
em N. Exemplo, com caixa de 0,1 kg:

```bash
BORDA=32 python3 mechanical/fontes/resistencia.py novo 0.1 2.3 0,50,100
```

Resultado da haste em bordas de 20, 32 e 44 mm: cerca de 14 MPa com 5 kg na ponta
e até 27 MPa com 10 kg, para 43,8 MPa de resistência do ASA. Mudar a malha de 2,0 para
2,5 mm varia o valor de 5 kg entre 12,5 e 14,6 MPa. Supõe a emenda das metades perfeita.

Comece pelos três gabaritos. Eles gastam cerca de 2 horas de impressão e mostram se a haste, o sensor e o conector vão encaixar antes das peças grandes.

## O que imprimir agora

Imprima agora os gabaritos. O G1 mostra a largura da borda, e é ela que define qual haste imprimir em seguida.

1. **G1, borda.** Encaixe o gabarito na borda da caixa d'água e feche a tampa por cima. A tampa precisa fechar e travar. Os riscos do gabarito marcam a cada 5 mm e mostram a largura da borda.
2. **G2, sensor.** O corpo do sensor precisa passar pela janela, com o cabo na abertura do lado, e os furos das abas precisam coincidir.
3. **G3, conector.** Descubra em qual furo o P4 fêmea e o plugue da fonte entram justos. Isso define as versões das peças 05 e 06.

Estas peças precisam esperar:

- **01, 02, 10 e 11 (caixa, botão e luz):** dependem da placa Rev 1.5, que ainda não foi fabricada, e do sensor conferido no G2.
- **05 e 06 (conector e anel):** dependem da medida feita com o G3.

Esta é uma versão de teste. As peças foram conferidas no computador, mas nenhuma foi impressa ainda.

## Em quais caixas d'água serve

A haste foi feita para caixas redondas de polietileno com a boca toda aberta, de 310 a 2.000 L. As medidas mudam de uma marca para outra, e nenhuma ficha consultada informa a largura da borda. Por isso, meça a sua antes de imprimir a haste.

| Medida da sua caixa | Faixa aceita |
| --- | --- |
| Largura da borda, de fora até a parede interna | 17 a 44 mm, com a haste do tamanho certo |
| Folga entre a borda e a lateral da tampa | 4,5 mm ou mais |
| Quanto a lateral da tampa desce | até 40 mm |
| Nível mais alto da água | 65 mm ou mais abaixo da borda |

### Qual haste imprimir

Meça a borda de fora até a parede interna, uns 12 mm abaixo do topo. A haste é fixa, então o tamanho precisa bater com essa medida. As diferenças pequenas são resolvidas com a borracha do pé.

| Largura medida | Haste | Borracha do pé (07) |
| --- | --- | --- |
| 31 a 32 mm | peças 03 e 04 da pasta `stl/` | 2 mm |
| 29 a 30 mm | peças 03 e 04 da pasta `stl/` | 4 mm |
| Outra medida | par A e B da pasta `outras_larguras` (20, 24, 28, 36, 40 ou 44), o primeiro tamanho igual ou maior que a borda | 2 mm se a diferença for de até 1 mm, 4 mm se for de 2 a 3 mm |

Exemplo: uma borda de 26 mm usa a haste de 28 com a borracha de 4 mm.

Pelas fichas dos fabricantes, a situação esperada é esta:

| Caixa | Situação |
| --- | --- |
| Fortlev, 310 a 2.000 L | Deve servir |
| Tigre com tampa de encaixe, 310 a 2.000 L | Deve servir. Na de 1.000 L, os últimos 9 cm de água podem não ser lidos |
| Amanco Wavin de boca aberta, 310 a 1.000 L | Deve servir |
| Fortlev e Tigre de 3.000 L | Serve em parte. A parede inclinada passa na frente do sensor nos últimos 25 a 40 cm |
| Tigre e Amanco Wavin fechadas, com boca de 64 cm | Não serve. A tampa gira ou trava no gargalo |
| Acqualimp com tampa click | Não confirmado. Só com o gabarito G1 |
| Fibrocimento e caixas quadradas | Não serve |

Esta versão não tem trava embaixo da aba. Com a haste fixa, uma trava rígida impediria o encaixe na borda. A tampa fechada e o pé seguram o aparelho.

## Configuração da impressora

Use ASA nas peças rígidas, porque ele aguenta sol e calor. A mesa precisa ter pelo menos 180 x 80 mm.

| Ajuste | Peças rígidas (ASA) | Peças flexíveis (TPU 95A) |
| --- | --- | --- |
| Bico | 0,4 mm | 0,4 mm |
| Altura da camada | 0,2 mm | 0,2 mm |
| Paredes | 4 | 4 |
| Preenchimento | 100% | 100% |
| Bico e mesa | siga o rótulo do filamento | siga o rótulo do filamento |
| Aba de aderência (brim) | 5 mm nas peças 01, 03 e 04 | não precisa |
| Suporte | não | só na peça 10 |

- Os STL já estão virados na posição certa. Não gire as peças: a resistência da haste depende disso.
- Imprima o ASA em impressora fechada e em lugar ventilado.
- Nos gabaritos, 15% de preenchimento basta, e pode ser PLA.
- Sem ASA, use PETG, mas cole a haste com epóxi. A acetona não solda PETG.

## Peças

Um aparelho completo gasta cerca de 180 g de filamento e 16 horas de impressão, sem contar os gabaritos. Os tempos são estimativas do PrusaSlicer e mudam com a impressora.

| Peça | Quantidade | Material | Tempo | Peso |
| --- | --- | --- | --- | --- |
| G1 gabarito da borda | 1 | PLA ou ASA | 1 h 10 | 16 g |
| G2 gabarito do sensor | 1 | PLA ou ASA | 15 min | 2 g |
| G3 gabarito do P4 | 1 | PLA ou ASA | 40 min | 5 g |
| 01 corpo da caixa | 1 | ASA | 4 h 10 | 38 g |
| 02 fundo da caixa | 1 | ASA | 1 h 50 | 14 g |
| 03 haste, metade A | 1 | ASA | 4 h 20 | 60 g |
| 04 haste, metade B | 1 | ASA | 4 h 25 | 60 g |
| 05 fundo do conector (10, 11 ou 12 mm) | 1 | ASA | 25 min | 3 g |
| 06 anel do plugue (9, 10 ou 11 mm) | 1 | TPU | 10 min | 1 g |
| 07 borracha do pé (2 ou 4 mm) | 1 | TPU | 20 ou 30 min | 3 ou 5 g |
| 08 junta da caixa | 1 | TPU | 5 min | 1 g |
| 09 junta do conector | 1 | TPU | 5 min | 1 g |
| 10 botão | 1 | TPU | 10 min | 1 g |
| 11 tubo de luz | 1 | PETG transparente | 5 min | 1 g |

![Peças na posição de impressão](docs/pecas_na_mesa.jpg)

## O que comprar

Prefira parafusos de inox, porque ficam perto da água.

| Item | Quantidade | Onde vai |
| --- | --- | --- |
| Parafuso M3 x 8 mm, cabeça cilíndrica allen | 10 | caixa na haste (4), fundo da caixa (4) e abas do sensor (2) |
| Parafuso M3 x 10 mm, cabeça panela | 2 | fundo do conector |
| Inserto de latão M3 x 5 mm, para plástico | 10 | ponta da haste (4), corpo da caixa (4) e fundo da caixa (2) |
| Parafuso autoatarraxante M2,5 x 6 mm | 1 | placa |
| P4 fêmea 5,5 x 2,1 mm com rabicho | 1 | conector |
| Fio de PTFE (Teflon) 24 AWG, até 1,2 mm por fora | 2 de 40 cm | dentro da haste |
| Silicone neutro, epóxi, acetona e termorretrátil | 1 de cada | vedação e colagem |

Faltam ainda a placa Rev 1.5, o sensor A02YYUW com carcaça e uma fonte de 12 V com plugue P4 de 5,5 x 2,1 mm.

## Montagem

![Vista explodida](docs/pecas.jpg)

### Haste

1. Encaixe as metades 03 e 04 sem cola. Elas precisam fechar sem fresta.
2. Assente os dois fios no canal. Deixe 6 cm de sobra na ponta da caixa e 5 cm na caixinha do conector.
3. Passe acetona nas duas faces com um pincel, longe dos fios, e feche. Prenda com grampos por 24 horas. Trabalhe em lugar ventilado e longe de fogo.
4. Com o ferro de solda, coloque os 4 insertos na ponta da haste.
5. Feche com silicone neutro as duas saídas do canal.

### Conector

1. Passe o P4 fêmea pela peça 05, com a boca alinhada ao degrau interno, e cole com epóxi. Não deixe cola entrar na boca.
2. Solde os fios do P4 nos fios da haste e isole com termorretrátil. O positivo é o pino central: confirme com um multímetro.
3. Dobre a sobra de fio dentro da caixinha. Ela permite trocar o conector depois.
4. Coloque a junta 09 e aperte a peça 05 com 2 parafusos M3 x 10.
5. Encaixe o anel 06 no bocal.

### Caixa

1. Com o ferro de solda, coloque 4 insertos nas orelhas do corpo 01 e 2 nas torres do fundo 02.
2. Cole o botão 10 por dentro do corpo 01, com silicone só na borda do disco. Cole o tubo de luz 11 do mesmo jeito.
3. Passe os fios da haste pelo furo do corpo e aperte os 4 parafusos M3 x 8 por dentro, com uma chave allen em L. Passe silicone em volta dos parafusos e do furo.
4. Passe silicone neutro em volta dos dois furos do fundo 02 e assente o sensor, com as faces que medem para fora. Prenda as abas com 2 parafusos M3 x 8. Limpe o silicone que sair pelas faces e espere curar.
5. Prenda os fios da fonte no borne da placa.
6. Encaixe a placa nos dois pinos do corpo e aperte o parafuso M2,5 de leve. O botão precisa clicar.
7. Ligue o cabo do sensor no J2 e enrole a sobra no espaço do lado da haste, longe da antena. O cabo tem 30 cm: se não couber, corte, emende e isole com termorretrátil.
8. Se quiser, coloque um sachê pequeno de sílica no vão embaixo da antena, para reduzir a umidade.
9. Coloque a junta 08 e feche o fundo com 4 parafusos M3 x 8, apertando em cruz.

### Na caixa d'água

1. Cole a borracha 07 no pé da haste com silicone neutro e espere curar.
2. Encaixe a haste na borda, de cima para baixo. A borracha precisa encostar na parede interna sem forçar.
3. Se sobrar folga, troque a borracha de 2 mm pela de 4 mm.
4. Ligue o plugue da fonte por baixo e deixe o cabo fazer uma curva para baixo, para a água pingar antes do conector.
5. Feche a tampa e confira se ela travou.

## Testes antes de instalar

Faça estes testes na bancada, sem a placa dentro nos dois primeiros.

- [ ] **Água na caixa:** feche a caixa com papel seco dentro e molhe por 10 minutos. O papel precisa sair seco.
- [ ] **Água no conector:** ligue o plugue desligado da tomada e molhe de cima por 10 minutos. O anel protege contra chuva e respingo, não contra mergulho.
- [ ] **Carga na haste:** prenda na borda e pendure 2 kg na ponta por 24 horas. Procure trincas e fresta na emenda.
- [ ] **Leitura:** compare a distância medida com uma trena, com a caixa cheia e com ela mais vazia.
- [ ] **Wi-Fi:** compare o sinal com a placa fora e dentro da caixa fechada, no lugar da instalação. A parede fica a menos de 1 mm da antena, e a Espressif recomenda 15 mm livres. O sensor também fica perto dela, 2 mm abaixo da placa e a 3 mm da faixa da antena.

Com 5 kg na ponta, a haste usa cerca de 30% da resistência do ASA nos três tamanhos calculados (20, 32 e 44 mm). A conta supõe uma emenda perfeita, e por isso o teste com peso é necessário. Sem a tampa fechada, o aparelho pode sair da borda com um esbarrão. Não levante o aparelho pela caixa.

## Fontes das medidas

As situações por modelo são estimativas feitas com os diâmetros e alturas destas fichas:

- [Fortlev, manual técnico de caixas d'água](https://www.fortlev.com.br/wp-content/uploads/2020/01/Manual_tecnico_fortlev_caixa_dagua.pdf)
- [Tigre, ficha técnica de caixas d'água, 2021](https://tigresite.s3.amazonaws.com/fichastecnica/default/files/produtos/ficha-tecnica/FT_Caixa%20D'%20A%CC%81gua_2021.pdf)
- [Amanco Wavin, ficha técnica de reservatórios](https://mediahub.wavin.com/m/513ff62e13762d2/original/FT-Reservatorios.pdf)
- [Acqualimp, caixa de 500 L com tampa click](https://www.aecweb.com.br/produto/caixa-dagua-agua-limpa-500-l-areia-acqualimp/79230)
