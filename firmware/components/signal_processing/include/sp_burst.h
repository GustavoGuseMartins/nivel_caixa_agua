/*
 * Processamento de uma rajada de amostras de distância.
 *
 * Pipeline: filtro de faixa -> mediana -> consenso em torno da mediana ->
 * média aparada (trimmed mean) das amostras concordantes. Também classifica o estado do
 * sensor, garantindo que uma falha nunca seja reportada como "caixa vazia".
 */
#ifndef SP_BURST_H
#define SP_BURST_H

#include "sp_types.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Máximo de amostras por rajada (especificação: 15 a 21). */
#define SP_BURST_MAX_SAMPLES 32

typedef struct {
    uint16_t min_valid_mm;     /**< Zona cega do sensor (A02YYUW: 30 mm). */
    uint16_t max_valid_mm;     /**< Alcance máximo (A02YYUW: 4500 mm). */
    uint8_t  min_valid_samples;/**< Mínimo de amostras dentro da faixa para OK. */
    float    trim_fraction;    /**< Fração descartada em CADA ponta (0 a <0.5). */
    uint16_t outlier_mm;       /**< Descarta |x - mediana| > outlier_mm; 0 desativa (e o consenso também). */
    float    min_consensus;    /**< Fração mínima das amostras na faixa que concorda com a mediana. */
} sp_burst_config_t;

/** Valores padrão: 30..4500 mm, mínimo 9 amostras, apara 20 %,
 *  outlier 80 mm, consenso de 60 %. */
void sp_burst_config_default(sp_burst_config_t *cfg);

typedef struct {
    sp_sensor_status_t status;
    float    distance_mm;   /**< Distância filtrada; válida só se status == OK. */
    float    median_mm;     /**< Mediana das amostras dentro da faixa. */
    float    stddev_mm;     /**< Desvio padrão das amostras usadas (água agitada / eco ruim). */
    uint8_t  in_range;      /**< Amostras dentro de [min_valid_mm, max_valid_mm]. */
    bool     no_consensus;  /**< Amostras divididas entre ecos diferentes (status OUT_OF_RANGE). */
    uint8_t  used;          /**< Amostras que entraram na média aparada. */
} sp_burst_result_t;

/**
 * Processa uma rajada.
 *
 * @param samples         Distâncias (mm) de frames com checksum válido.
 * @param n               Quantidade de amostras (até SP_BURST_MAX_SAMPLES; o excedente é ignorado).
 * @param checksum_errors Frames descartados por checksum durante a rajada.
 *
 * Classificação quando não há amostras suficientes dentro da faixa:
 *  - checksum_errors >= frames válidos (e > 0) -> CHECKSUM_ERROR
 *  - frames fora da faixa >= frames na faixa (e > 0) -> OUT_OF_RANGE
 *  - caso contrário (sensor mudo ou poucos frames) -> SENSOR_TIMEOUT
 *
 * Com amostras suficientes, mas sem consenso (menos de `min_valid_samples` ou
 * de `min_consensus` a até `outlier_mm` da mediana), não dá para saber qual eco
 * é a água: OUT_OF_RANGE com `no_consensus`, nunca a média dos ecos.
 */
sp_burst_result_t sp_burst_process(const sp_burst_config_t *cfg,
                                   const uint16_t *samples, size_t n,
                                   uint16_t checksum_errors);

#ifdef __cplusplus
}
#endif

#endif /* SP_BURST_H */
