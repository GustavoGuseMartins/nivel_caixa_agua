/*
 * Modo de recuperação BLE (docs/ble_protocol.md, seção 6).
 *
 * Aparelho já configurado que fica muito tempo sem Wi-Fi (roteador trocado,
 * senha alterada) reinicia com o BLE aberto por uma janela curta, aceitando
 * só novas credenciais de Wi-Fi. Sem sucesso, volta ao modo normal e tenta o
 * Wi-Fi antigo; se continuar fora, repete a cada `retry_after_s`.
 */
#ifndef RECOVERY_H
#define RECOVERY_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint32_t first_after_s; /**< Wi-Fi fora por este tempo => primeira janela. */
    uint32_t retry_after_s; /**< Depois de uma janela sem sucesso, espera este tempo. */
} recovery_cfg_t;

typedef struct {
    bool     came_from_recovery; /**< Este boot é a volta de uma janela de recuperação. */
    uint32_t wifi_down_s;        /**< Tempo contínuo sem Wi-Fi (desde o boot, se nunca conectou). */
    bool     busy;               /**< OTA gravando ou botão pressionado: não interromper. */
} recovery_input_t;

bool recovery_due(const recovery_cfg_t *cfg, const recovery_input_t *in);

#ifdef __cplusplus
}
#endif

#endif /* RECOVERY_H */
