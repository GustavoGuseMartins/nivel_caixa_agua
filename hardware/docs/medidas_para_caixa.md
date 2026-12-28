# Medidas da placa para a caixa impressa em 3D (Rev 1.5)

Origem no **canto inferior esquerdo** da placa, vista por cima, com o USB-C
embaixo e a antena em cima. X para a direita, Y para cima, em mm. Alturas
contadas a partir da face de cima da placa.

O modelo [`monitor_nivel_v0_placa.step`](monitor_nivel_v0_placa.step) usa a mesma
origem (Z = 0 na face de baixo da placa). Ele traz a placa com os furos e blocos
no lugar das peças altas, já com o plugue do sensor encaixado (tamanho aproximado).

## Placa

| Item | Medida |
|---|---|
| Contorno | 38 × 46,5 mm, cantos com raio de 1 mm, espessura de 1,6 mm |
| H1 e H2, junto da antena | furos de 2,7 mm em (3,5; 43) e (34,5; 43). **Só pinos de plástico impressos, de 2,4 mm.** Nunca parafuso ou inserto de metal |
| H3, embaixo | furo de 2,7 mm em (7,3; 2,1), para parafuso M2.5 com cabeça de até 5 mm |
| Apoio perto do borne | encosto por baixo da borda inferior, entre X de 20 e 28, para a placa não ceder ao apertar os fios |
| Face de baixo | sem componentes, mas os pinos do borne descem cerca de 3,5 mm em (32,2; 5) e (35,7; 5): aparar e isolar se houver algo embaixo |

O H3 fica a 0,75 mm da borda de baixo: apertar o parafuso de leve.

## Peças que a caixa precisa respeitar

| Peça | X | Y | Altura |
|---|---|---|---|
| Borne da fonte (J4) | cerca de 30,3 a 37,5 | cerca de 0,4 a 8,2 | 8,8 mm |
| USB-C (J1) | 19,9 a 29,0 (centro em 24,4) | passa 0,55 mm da borda de baixo | cerca de 3,3 mm |
| Conector do sensor (J2), lateral | 0,5 a 8,3 | 13,1 a 25,1 | cerca de 5,5 mm |
| Botão da tampa (SW3) | 30,2 a 36,8 (centro em 33,5) | 19,4 a 24,6 (centro em 22) | 1,5 mm |
| ESP32 (U1) | 9,0 a 27,0 | 26,2 a 46,3 | cerca de 3,3 mm |
| Botão RST (SW1) | 0,5 a 5,7 | 26,8 a 33,3 | cerca de 1,6 mm |
| Botão BOOT (SW2) | 30,5 a 37,1 | 33,8 a 39,0 | cerca de 1,6 mm |
| Indutor do conversor (L1) | 4,7 a 8,8 | 5,4 a 9,6 | cerca de 3 mm |
| LED de status (D1) | 14,75 | 23,3 | menos de 1 mm |

As alturas de J4 e SW3 vêm da ficha da peça. A do J2 precisa ser conferida no desenho da JST. As marcadas com "cerca de" são
aproximadas: deixe pelo menos 1 mm de folga.

## Espaço em volta

- **Antena:** a faixa de Y acima de 40, em toda a largura da placa, não pode ter metal
  por cima, por baixo nem à frente (parafuso, inserto, prensa-cabo metálico, fio).
  A Espressif recomenda **15 mm livres** entre a antena e a caixa, em todas as
  direções. Atrás da antena há a própria placa, o que foi aceito no protótipo.
- **USB-C:** só para gravar o firmware antes de montar. **Não precisa de abertura**
  nem de espaço para o cabo. Para regravar por cabo, tira-se a placa da caixa.
- **Borne da fonte:** os fios saem para baixo e os parafusos ficam virados para a tampa.
- **J2:** o plugue entra pela esquerda. Reservar cerca de 10 mm à esquerda de X = 0.
- **Botão BOOT (SW2):** fica 14 mm acima do SW3 e tem a mesma altura. O pino da tampa só
  pode encostar no SW3.

## Caixa de impressão v10

Arquivos, impressão e montagem em [`mechanical/`](../../mechanical/README.md).

A caixa atual fica pendurada na borda da caixa d'água, com o sensor
preso por fora, embaixo. O corpo mede 58 × 52,5 × 18 mm, sem contar as orelhas dos parafusos.
Há 4,4 mm livres embaixo da placa, então os pinos do J4 não precisam ser aparados.
Botão, LED, furos e conector foram conferidos com o modelo dela, sem colisão.

Ela **não segue os 15 mm livres** em volta da antena: o plástico fica a menos de 1 mm
e o sensor, cerca de 7 mm abaixo da placa.
Plástico atrapalha bem menos que metal, mas o sinal Wi-Fi precisa ser medido com a caixa
montada.

## Material e vedação

- Imprimir em **ASA ou PETG**, não em PLA, que amolece com o calor do telhado.
  Não usar filamento com fibra de carbono ou metal: atrapalha o Wi-Fi.
- Peça impressa não é estanque por si só. Usar paredes de 3 mm ou mais, junta de
  borracha na tampa e testar com água antes de instalar.
- Entrada de cabos longe da antena.
