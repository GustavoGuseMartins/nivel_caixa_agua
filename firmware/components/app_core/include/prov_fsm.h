/*
 * Estado do pareamento BLE (docs/ble_protocol.md, seções 3 e 5).
 *
 * Só a decisão: quando chamar o servidor, o que o endpoint `status` responde
 * e quando encerrar. Quem recebe BLE e fala com o Wi-Fi é provisioning.c, que
 * protege esta estrutura com um lock. Sem ESP-IDF, para ser testado em host.
 */
#ifndef PROV_FSM_H
#define PROV_FSM_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    PROV_ST_IDLE = 0,
    PROV_ST_CONNECTING_WIFI,
    PROV_ST_WIFI_OK,
    PROV_ST_WIFI_AUTH_FAIL,
    PROV_ST_WIFI_NOT_FOUND,
    PROV_ST_CLOUD_BOUND,
    PROV_ST_ERROR,
} prov_state_t;

/** Resultado de POST /v1/device-api/claim. */
typedef enum {
    CLAIM_OK = 0,
    CLAIM_REJECTED,        /**< Token inválido ou resposta inesperada. */
    CLAIM_EXPIRED,         /**< Token vencido ou já usado. */
    CLAIM_NOT_VERIFIED,    /**< Prova de posse recusada ou aparelho não registrado. */
    CLAIM_ALREADY_CLAIMED, /**< O aparelho é de outra conta. */
    CLAIM_NO_INTERNET,     /**< Servidor fora de alcance ou com erro. */
    CLAIM_STORAGE_ERROR,   /**< Aceito, mas não foi possível gravar a credencial. */
} claim_result_t;

typedef enum {
    PROV_ACT_NONE = 0,
    PROV_ACT_CLAIM,        /**< Chamar o servidor e devolver prov_fsm_claim_result(). */
    PROV_ACT_EXIT_OK,
    PROV_ACT_EXIT_TIMEOUT,
} prov_action_t;

typedef struct {
    prov_state_t state;
    const char  *detail;         /**< Código do erro ou NULL. */
    bool         has_creds;      /**< Já estava vinculado ao entrar no pareamento. */
    bool         wifi_ok;
    bool         server_reached; /**< O servidor respondeu pela rede atual. */
    bool         claim_wanted;   /**< O app pediu vínculo nesta sessão. */
    bool         claim_pending;
    bool         claim_busy;
    bool         claim_stale;    /**< A rede mudou durante a chamada em andamento. */
    bool         status_read;
    uint32_t     timeout_s;      /**< 0 = sem prazo. */
    int64_t      last_activity_us;
    int64_t      bound_at_us;
} prov_fsm_t;

void prov_fsm_init(prov_fsm_t *f, bool has_creds, uint32_t timeout_s, int64_t now_us);

/** O app usou o aparelho (dev-info, calib...): renova o prazo. */
void prov_fsm_activity(prov_fsm_t *f, int64_t now_us);
void prov_fsm_cred_recv(prov_fsm_t *f, int64_t now_us);
void prov_fsm_wifi_ok(prov_fsm_t *f);
void prov_fsm_wifi_fail(prov_fsm_t *f, bool auth_error);
/** O app quer trocar uma rede que já tinha sido aceita nesta sessão. */
void prov_fsm_wifi_reset(prov_fsm_t *f, int64_t now_us);
void prov_fsm_claim_received(prov_fsm_t *f, int64_t now_us);
void prov_fsm_claim_result(prov_fsm_t *f, claim_result_t r, int64_t now_us);
/** Estado para o endpoint `status`; registra que o app leu o CLOUD_BOUND. */
prov_state_t prov_fsm_read_status(prov_fsm_t *f, const char **detail);

prov_action_t prov_fsm_next(prov_fsm_t *f, int64_t now_us);

/** Ao sair: true mantém a rede nova; false volta para a anterior. */
bool prov_fsm_keep_new_wifi(const prov_fsm_t *f);

const char *prov_state_str(prov_state_t st);

/** Código HTTP do claim -> resultado (0 ou negativo = sem resposta). */
claim_result_t claim_result_from_http(int status);
/** Texto do `detail` do endpoint `status`. */
const char *claim_result_str(claim_result_t r);

#ifdef __cplusplus
}
#endif

#endif /* PROV_FSM_H */
