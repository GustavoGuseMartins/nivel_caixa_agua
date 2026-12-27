# Medidas da placa para a caixa impressa em 3D (Rev 1.3)

Origem no **canto inferior esquerdo** da placa, vista por cima, com o USB-C
embaixo e a antena em cima. X para a direita, Y para cima, em mm. Alturas
contadas a partir da face de cima da placa.

O modelo [`monitor_nivel_v0_placa.step`](monitor_nivel_v0_placa.step) usa a mesma
origem (Z = 0 na face de baixo da placa). Ele traz a placa com os furos e blocos
no lugar das peças altas, já com os plugues do sensor e da tampa encaixados.

## Placa

| Item | Medida |
|---|---|
| Contorno | 66 × 50 mm, cantos com raio de 2 mm, espessura de 1,6 mm |
| Furos de fixação | 4 furos de 3,2 mm (M3) em (3,5; 3,5), (62,5; 3,5), (3,5; 46,5), (62,5; 46,5) |
| Entre centros dos furos | 59 × 43 mm |
| Apoio e cabeça do parafuso | até 6,5 mm de diâmetro |
| Face de baixo | sem componentes, mas os pinos do borne passam da placa; deixar 5 mm ou mais livres |

## Peças que a caixa precisa respeitar

| Peça | X | Y | Altura |
|---|---|---|---|
| Borne da fonte (J4) | cerca de 51,1 a 58,2 | cerca de 0,5 a 8,2 | 8,8 mm |
| USB-C (J1) | 40,5 a 49,5 (centro em 45) | passa 0,55 mm da borda de baixo | cerca de 3,3 mm |
| Conector do sensor (J2) | 0,9 a 6,0 | 19,0 a 31,0 | 6,6 mm; 8,6 mm com o plugue |
| Conector da tampa (J3) | 56,9 a 62,0 | 18,5 a 30,5 | 6,6 mm; 8,6 mm com o plugue |
| ESP32 (U1) | 31,0 a 49,0 | 29,7 a 49,8 | cerca de 3,3 mm |
| Botões RST e BOOT | 11,2 a 17,8 | 30,4 a 44,0 | cerca de 1,6 mm |
| Indutor do conversor (L1) | 19,6 a 23,6 | 6,8 a 10,8 | cerca de 3 mm |
| LED interno (D1) | 23,4 | 35,1 | menos de 1 mm |

As alturas de J2, J3 e J4 vêm da ficha da peça. As marcadas com "cerca de" são
aproximadas: deixe pelo menos 1 mm de folga.

## Espaço em volta

- **Antena:** a faixa X de 25,8 a 54,3 e Y de 43,5 para cima não pode ter metal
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

Seguindo isso, o espaço interno fica em torno de **72 × 95 × 40 mm**
(largura × altura × profundidade).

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
