/* Contrato de pinos com o hardware (hardware/docs/especificacao_hardware_v0.md). */
#ifndef BOARD_H
#define BOARD_H

#define BOARD_GPIO_SENSOR_RX 4  /* UART1 RX <- TX do A02YYUW */
#define BOARD_GPIO_SENSOR_TX 5  /* UART1 TX -> RX do A02YYUW */
#define BOARD_GPIO_BUTTON    3  /* botão da tampa, ativo em LOW, wake do Deep Sleep */
#define BOARD_GPIO_LED       6  /* LED de status da tampa */

#endif /* BOARD_H */
