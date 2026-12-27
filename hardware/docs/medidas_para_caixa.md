# Medidas da placa para a caixa impressa em 3D (Rev 1.4)

Origem no **canto inferior esquerdo** da placa, vista por cima, com o USB-C
embaixo e a antena em cima. X para a direita, Y para cima, em mm. Alturas
contadas a partir da face de cima da placa.

O modelo [`monitor_nivel_v0_placa.step`](monitor_nivel_v0_placa.step) usa a mesma
origem (Z = 0 na face de baixo da placa). Ele traz a placa com os furos e blocos
no lugar das peças altas, já com os plugues do sensor e da tampa encaixados.

## Placa

| Item | Medida |
|---|---|
| Contorno | 38 × 46,5 mm, cantos com raio de 1 mm, espessura de 1,6 mm |
| H1 e H2, junto da antena | furos de 2,7 mm em (3,5; 43) e (34,5; 43). **Só pinos de plástico impressos, de 2,4 mm.** Nunca parafuso ou inserto de metal |
| H3, embaixo | furo de 2,7 mm em (7,3; 2,1), para parafuso M2.5 com cabeça de até 5 mm |
| Apoio perto do borne | encosto por baixo da borda inferior, entre X de 20 e 28, para a placa não ceder ao apertar os fios |
| Face de baixo | sem componentes, mas os pinos do borne passam da placa; deixar 5 mm ou mais livres |

O H3 fica a 0,75 mm da borda de baixo: apertar o parafuso de leve.

## Peças que a caixa precisa respeitar

| Peça | X | Y | Altura |
|---|---|---|---|
| Borne da fonte (J4) | cerca de 30,3 a 37,5 | cerca de 0,4 a 8,2 | 8,8 mm |
| USB-C (J1) | 19,9 a 29,0 (centro em 24,4) | passa 0,55 mm da borda de baixo | cerca de 3,3 mm |
| Conector do sensor (J2) | 0,9 a 6,0 | 13,1 a 25,1 | 6,6 mm; 8,6 mm com o plugue |
| Conector da tampa (J3) | 32,0 a 37,1 | 11,9 a 23,9 | 6,6 mm; 8,6 mm com o plugue |
| ESP32 (U1) | 9,0 a 27,0 | 26,2 a 46,3 | cerca de 3,3 mm |
| Botão RST (SW1) | 0,5 a 5,7 | 26,8 a 33,3 | cerca de 1,6 mm |
| Botão BOOT (SW2) | 30,5 a 37,1 | 33,8 a 39,0 | cerca de 1,6 mm |
| Indutor do conversor (L1) | 4,7 a 8,8 | 5,4 a 9,6 | cerca de 3 mm |
| LED interno (D1) | 14,5 | 23,3 | menos de 1 mm |

As alturas de J2, J3 e J4 vêm da ficha da peça. As marcadas com "cerca de" são
aproximadas: deixe pelo menos 1 mm de folga.

## Espaço em volta

- **Antena:** a faixa de Y acima de 40, em toda a largura da placa, não pode ter metal
  por cima, por baixo nem à frente (parafuso, inserto, prensa-cabo metálico, fio).
  A Espressif recomenda **15 mm livres** entre a antena e a caixa, em todas as
  direções. Atrás da antena há a própria placa, o que foi aceito no protótipo.
- **USB-C:** só para gravar o firmware antes de montar. **Não precisa de abertura**
  nem de espaço para o cabo. Para regravar por cabo, tira-se a placa da caixa.
- **Borne da fonte:** os fios saem para baixo e os parafusos ficam virados para a
  tampa. Reservar cerca de 30 mm entre a borda de baixo da placa e a parede, para a
  porca do prensa-cabo e a curva dos fios.
- **J2 e J3:** os fios saem para cima. Reservar cerca de 10 mm acima do plugue.
- **Altura interna:** 30 mm ou mais acima da placa se o botão ficar na tampa.
  Medir a parte de trás do botão comprado.

## Tamanho interno da caixa

| | Rev 1.3 | Rev 1.4 | O que define a medida agora |
|---|---|---|---|
| Largura | 72 mm | **50 mm** | 15 mm livres de cada lado da antena (X de -6 a 42) |
| Altura | 95 mm | **92 mm** | 15 mm acima da antena, a placa e 30 mm para os fios |
| Profundidade | 40 mm | **40 mm** | botão na tampa e curva dos fios |
| Volume | 274 cm³ | **184 cm³** | cerca de 33% menor |

A placa perdeu 46% da área, mas a caixa encolhe menos: altura e profundidade
dependem da antena, dos fios e do botão, não da placa. São estimativas, a confirmar
com o botão e os prensa-cabos em mãos. Dois PG7 cabem lado a lado na parede de baixo.

## Material e vedação

- Imprimir em **ASA ou PETG**, não em PLA, que amolece com o calor do telhado.
  Não usar filamento com fibra de carbono ou metal: atrapalha o Wi-Fi.
- Peça impressa não é estanque por si só. Usar paredes de 3 mm ou mais, junta de
  borracha na tampa e testar com água antes de instalar.
- Prensa-cabos e entrada de cabos na parede **de baixo**, longe da antena.

## Prensa-cabos

O PG7 aceita cabo de 3 a 6,5 mm, mas o conector montado não passa por ele.

- **Sensor:** soltar os terminais do conector JST-PH, passar os fios e encaixar
  de novo na mesma ordem.
- **Fonte:** cortar o plugue P4, passar o cabo por um PG7 comum e prender os fios no
  borne. A fonte pode ser de 5 a 12 V; acima de 5 m de cabo, usar 12 V. O cabo precisa ser redondo para vedar; cabo chato de dois fios não veda bem.

Comprar os prensa-cabos e os cabos antes de fechar os furos da caixa.
