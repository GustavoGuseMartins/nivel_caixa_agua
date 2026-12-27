#include "prov_fsm.h"

#include <stddef.h>
#include <string.h>

#define BOUND_READ_GRACE_US 2000000  /* o app leu o CLOUD_BOUND */
#define BOUND_MAX_WAIT_US   15000000 /* o app sumiu antes de ler */

static void set_state(prov_fsm_t *f, prov_state_t st, const char *detail)
{
    f->state = st;
    f->detail = detail;
}

static void set_bound(prov_fsm_t *f, int64_t now_us)
{
    set_state(f, PROV_ST_CLOUD_BOUND, NULL);
    f->bound_at_us = now_us;
    f->status_read = false;
}

void prov_fsm_init(prov_fsm_t *f, bool has_creds, uint32_t timeout_s, int64_t now_us)
{
    memset(f, 0, sizeof(*f));
    f->has_creds = has_creds;
    f->timeout_s = timeout_s;
    f->last_activity_us = now_us;
}

void prov_fsm_activity(prov_fsm_t *f, int64_t now_us)
{
    f->last_activity_us = now_us;
}

/* A rede deixou de valer: o que se sabia sobre ela também. */
static void drop_wifi(prov_fsm_t *f)
{
    f->wifi_ok = false;
    f->server_reached = false;
    f->claim_stale = f->claim_busy;
}

void prov_fsm_cred_recv(prov_fsm_t *f, int64_t now_us)
{
    prov_fsm_activity(f, now_us);
    drop_wifi(f);
    set_state(f, PROV_ST_CONNECTING_WIFI, NULL);
}

void prov_fsm_wifi_ok(prov_fsm_t *f)
{
    f->wifi_ok = true;
    /* Uma reconexão da mesma rede não apaga o resultado do vínculo. */
    if (f->state != PROV_ST_ERROR && f->state != PROV_ST_CLOUD_BOUND) {
        set_state(f, PROV_ST_WIFI_OK, NULL);
    }
}

void prov_fsm_wifi_fail(prov_fsm_t *f, bool auth_error)
{
    drop_wifi(f);
    if (f->state != PROV_ST_CLOUD_BOUND) {
        set_state(f, auth_error ? PROV_ST_WIFI_AUTH_FAIL : PROV_ST_WIFI_NOT_FOUND, NULL);
    }
}

void prov_fsm_wifi_reset(prov_fsm_t *f, int64_t now_us)
{
    prov_fsm_activity(f, now_us);
    drop_wifi(f);
    set_state(f, PROV_ST_IDLE, NULL);
}

void prov_fsm_claim_received(prov_fsm_t *f, int64_t now_us)
{
    prov_fsm_activity(f, now_us);
    if (f->state == PROV_ST_CLOUD_BOUND) {
        return;
    }
    f->claim_wanted = true;
    f->claim_pending = true;
    /* O erro da tentativa anterior não vale para esta: sem isto o app leria o
     * erro velho no próximo `status` e desistiria. */
    if (f->wifi_ok) {
        set_state(f, PROV_ST_WIFI_OK, NULL);
    } else if (f->state != PROV_ST_CONNECTING_WIFI) {
        set_state(f, PROV_ST_IDLE, NULL);
    }
}

void prov_fsm_claim_result(prov_fsm_t *f, claim_result_t r, int64_t now_us)
{
    bool stale = f->claim_stale;
    f->claim_busy = false;
    f->claim_stale = false;
    prov_fsm_activity(f, now_us);

    if (r == CLAIM_OK) {
        f->claim_pending = false;
        /* Se a rede mudou no meio, falta confirmar a nova; o vínculo já vale. */
        f->has_creds = true;
        if (stale) {
            f->claim_wanted = false;
            return;
        }
        f->server_reached = true;
        set_bound(f, now_us);
        return;
    }
    if (stale) {
        return;
    }
    if (r != CLAIM_NO_INTERNET) {
        f->server_reached = true;
    }
    if (!f->claim_pending) { /* se já chegou outro pedido, ele decide */
        set_state(f, PROV_ST_ERROR, claim_result_str(r));
    }
}

prov_state_t prov_fsm_read_status(prov_fsm_t *f, const char **detail)
{
    if (f->state == PROV_ST_CLOUD_BOUND) {
        f->status_read = true;
    }
    if (detail) {
        *detail = f->detail;
    }
    return f->state;
}

prov_action_t prov_fsm_next(prov_fsm_t *f, int64_t now_us)
{
    if (f->state == PROV_ST_WIFI_OK && f->has_creds && !f->claim_wanted) {
        /* Só trocou o Wi-Fi: o vínculo é o mesmo. */
        set_bound(f, now_us);
    }
    if (f->state == PROV_ST_CLOUD_BOUND) {
        int64_t since = now_us - f->bound_at_us;
        return since > (f->status_read ? BOUND_READ_GRACE_US : BOUND_MAX_WAIT_US) ? PROV_ACT_EXIT_OK
                                                                                   : PROV_ACT_NONE;
    }
    if (f->wifi_ok && f->claim_pending && !f->claim_busy) {
        f->claim_pending = false;
        f->claim_busy = true;
        f->claim_stale = false;
        return PROV_ACT_CLAIM;
    }
    /* O prazo vale mesmo com o Wi-Fi conectado: um vínculo que falhou não pode
     * prender no pareamento um aparelho que já funcionava. */
    if (f->timeout_s && !f->claim_busy &&
        now_us - f->last_activity_us > (int64_t)f->timeout_s * 1000000) {
        return PROV_ACT_EXIT_TIMEOUT;
    }
    return PROV_ACT_NONE;
}

bool prov_fsm_keep_new_wifi(const prov_fsm_t *f)
{
    return f->state == PROV_ST_CLOUD_BOUND || (f->wifi_ok && f->server_reached);
}

const char *prov_state_str(prov_state_t st)
{
    switch (st) {
    case PROV_ST_IDLE:            return "IDLE";
    case PROV_ST_CONNECTING_WIFI: return "CONNECTING_WIFI";
    case PROV_ST_WIFI_OK:         return "WIFI_OK";
    case PROV_ST_WIFI_AUTH_FAIL:  return "WIFI_AUTH_FAIL";
    case PROV_ST_WIFI_NOT_FOUND:  return "WIFI_NOT_FOUND";
    case PROV_ST_CLOUD_BOUND:     return "CLOUD_BOUND";
    case PROV_ST_ERROR:           return "ERROR";
    }
    return "ERROR";
}

claim_result_t claim_result_from_http(int status)
{
    switch (status) {
    case 200: return CLAIM_OK;
    case 403: return CLAIM_NOT_VERIFIED;
    case 409: return CLAIM_ALREADY_CLAIMED;
    case 410: return CLAIM_EXPIRED;
    case 408:
    case 429: return CLAIM_NO_INTERNET; /* passageiro: vale tentar de novo */
    default:  return status >= 400 && status < 500 ? CLAIM_REJECTED : CLAIM_NO_INTERNET;
    }
}

const char *claim_result_str(claim_result_t r)
{
    switch (r) {
    case CLAIM_OK:              return NULL;
    case CLAIM_REJECTED:        return "CLAIM_REJECTED";
    case CLAIM_EXPIRED:         return "CLAIM_EXPIRED";
    case CLAIM_NOT_VERIFIED:    return "DEVICE_NOT_VERIFIED";
    case CLAIM_ALREADY_CLAIMED: return "ALREADY_CLAIMED";
    case CLAIM_NO_INTERNET:     return "NO_INTERNET";
    case CLAIM_STORAGE_ERROR:   return "STORAGE_ERROR";
    }
    return "CLAIM_REJECTED";
}
