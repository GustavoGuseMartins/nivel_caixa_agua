/*
 * Parser do protocolo UART do sensor ultrassônico A02YYUW (portátil, sem
 * dependência de hardware — testável em host).
 *
 * Frame de 4 bytes: 0xFF, DATA_H, DATA_L, SUM
 *   SUM         = (0xFF + DATA_H + DATA_L) & 0xFF
 *   distance_mm = (DATA_H << 8) | DATA_L
 *
 * O parser ressincroniza sozinho: em caso de checksum inválido, descarta só
 * o primeiro byte e procura o próximo 0xFF dentro da janela (DATA_L e SUM
 * podem valer 0xFF legitimamente).
 */
#ifndef A02YYUW_PARSER_H
#define A02YYUW_PARSER_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define A02YYUW_HEADER     0xFFu
#define A02YYUW_FRAME_LEN  4u

typedef enum {
    A02_PARSE_NONE = 0,       /**< Byte consumido, frame ainda incompleto. */
    A02_PARSE_FRAME,          /**< Frame válido em *out_mm. */
    A02_PARSE_CHECKSUM_ERROR, /**< Frame com checksum inválido descartado. */
} a02_parse_result_t;

typedef struct {
    uint8_t  buf[A02YYUW_FRAME_LEN];
    uint8_t  len;
    uint32_t bytes_received;
    uint32_t frames_ok;
    uint32_t checksum_errors;
} a02_parser_t;

void a02_parser_reset(a02_parser_t *p);

/** Alimenta um byte. Em A02_PARSE_FRAME, grava a distância em *out_mm. */
a02_parse_result_t a02_parser_feed(a02_parser_t *p, uint8_t byte, uint16_t *out_mm);

/** Monta um frame válido (útil para testes e simuladores). */
void a02_frame_encode(uint16_t distance_mm, uint8_t out[A02YYUW_FRAME_LEN]);

#ifdef __cplusplus
}
#endif

#endif /* A02YYUW_PARSER_H */
