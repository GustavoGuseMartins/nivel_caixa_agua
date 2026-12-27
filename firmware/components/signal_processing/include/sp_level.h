/*
 * Conversão distância -> nível (%) e volume (litros).
 *
 *   nivel(%) = clamp((D_vazio - D_atual) / (D_vazio - D_cheio) * 100, 0, 100)
 *
 * Uma distância além de D_vazio + margem não é "caixa vazia": o fundo é o
 * alvo mais distante possível, então só pode ser eco falso, calibração errada
 * ou sensor deslocado. Nesse caso não há nível (SP_ERR_BEYOND_EMPTY).
 *
 * Volume é opcional e depende do perfil geométrico do reservatório. A altura
 * útil de água considerada é H = D_vazio - D_cheio (0 % a 100 %).
 */
#ifndef SP_LEVEL_H
#define SP_LEVEL_H

#include "sp_types.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Distância mínima permitida para D_cheio (folga acima da zona cega). */
#define SP_CAL_MIN_FULL_MM  50u
/** Distância máxima permitida para D_vazio (alcance do sensor). */
#define SP_CAL_MAX_EMPTY_MM 4500u
/** Altura útil mínima (D_vazio - D_cheio): abaixo disso o erro do sensor domina. */
#define SP_CAL_MIN_SPAN_MM  100u
/** Margem além de D_vazio: o maior entre este piso e SP_EMPTY_MARGIN_PCT de D_vazio. */
#define SP_EMPTY_MARGIN_MIN_MM 50.0f
/** Cobre a deriva da velocidade do som (~0,18 %/°C) em cerca de 28 °C. */
#define SP_EMPTY_MARGIN_PCT    5.0f

typedef struct {
    uint16_t d_empty_mm; /**< Distância sensor -> fundo (0 %). */
    uint16_t d_full_mm;  /**< Distância sensor -> nível máximo (100 %). */
} sp_calibration_t;

/** Valida `d_full_mm >= 50`, `d_empty_mm - d_full_mm >= 100` e `d_empty_mm <= 4500`. */
sp_err_t sp_calibration_validate(const sp_calibration_t *cal);

/** Maior distância aceita como água ou fundo da caixa: D_vazio + margem. */
float sp_max_distance_mm(const sp_calibration_t *cal);

/**
 * Calcula o nível em % (limitado a [0, 100]).
 * SP_ERR_BEYOND_EMPTY se a distância passar de sp_max_distance_mm(); `out_pct`
 * não é alterado em caso de erro.
 */
sp_err_t sp_level_pct(const sp_calibration_t *cal, float distance_mm, float *out_pct);

/* ---------------------- Perfil geométrico -------------------------------- */

typedef enum {
    SP_GEOM_NONE = 0,    /**< Sem volume. */
    SP_GEOM_CYLINDER,    /**< a_mm = diâmetro. */
    SP_GEOM_RECTANGULAR, /**< a_mm = largura, b_mm = comprimento. */
    SP_GEOM_FRUSTUM,     /**< Tronco de cone (caixa de polietileno):
                              a_mm = diâmetro da base (fundo),
                              b_mm = diâmetro no nível 100 %. */
} sp_geom_type_t;

typedef struct {
    sp_geom_type_t type;
    uint16_t a_mm;
    uint16_t b_mm;
} sp_geometry_t;

sp_err_t sp_geometry_validate(const sp_geometry_t *geom);

/**
 * Volume de água em litros para a distância medida.
 * A altura de água é limitada a [0, H]; acima de 100 % o volume satura.
 * Além do fundo + margem devolve SP_ERR_BEYOND_EMPTY, como sp_level_pct().
 */
sp_err_t sp_volume_liters(const sp_calibration_t *cal, const sp_geometry_t *geom,
                          float distance_mm, float *out_liters);

#ifdef __cplusplus
}
#endif

#endif /* SP_LEVEL_H */
