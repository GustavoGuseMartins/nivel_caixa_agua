/* Pareamento: laço, nova tentativa de vínculo, prazo e volta da rede antiga. */
#include <string.h>

#include "prov_fsm.h"
#include "test_harness.h"

#define S 1000000LL

static bool status_is(prov_fsm_t *f, prov_state_t st, const char *detail)
{
    const char *d = NULL;
    prov_state_t got = prov_fsm_read_status(f, &d);
    return got == st && (detail ? (d && strcmp(d, detail) == 0) : d == NULL);
}

static void test_first_pairing(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, false, 0, 0);
    prov_fsm_claim_received(&f, 1 * S);
    CHECK(prov_fsm_next(&f, 1 * S) == PROV_ACT_NONE); /* sem Wi-Fi ainda */
    prov_fsm_cred_recv(&f, 2 * S);
    CHECK(status_is(&f, PROV_ST_CONNECTING_WIFI, NULL));
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 3 * S) == PROV_ACT_CLAIM);
    CHECK(prov_fsm_next(&f, 3 * S) == PROV_ACT_NONE); /* uma chamada por pedido */
    prov_fsm_claim_result(&f, CLAIM_OK, 4 * S);
    CHECK(prov_fsm_next(&f, 7 * S) == PROV_ACT_NONE); /* espera o app ler */
    CHECK(status_is(&f, PROV_ST_CLOUD_BOUND, NULL));
    CHECK(prov_fsm_next(&f, 7 * S) == PROV_ACT_EXIT_OK);
    CHECK(prov_fsm_keep_new_wifi(&f));
}

static void test_bound_exits_even_if_app_vanishes(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, false, 0, 0);
    prov_fsm_claim_received(&f, 0);
    prov_fsm_cred_recv(&f, 0);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 0) == PROV_ACT_CLAIM);
    prov_fsm_claim_result(&f, CLAIM_OK, 0);
    CHECK(prov_fsm_next(&f, 14 * S) == PROV_ACT_NONE);
    CHECK(prov_fsm_next(&f, 16 * S) == PROV_ACT_EXIT_OK);
}

static void test_retry_does_not_see_old_error(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, false, 0, 0);
    prov_fsm_claim_received(&f, 0);
    prov_fsm_cred_recv(&f, 0);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 0) == PROV_ACT_CLAIM);
    prov_fsm_claim_result(&f, CLAIM_REJECTED, S);
    CHECK(status_is(&f, PROV_ST_ERROR, "CLAIM_REJECTED"));
    CHECK(prov_fsm_next(&f, 2 * S) == PROV_ACT_NONE); /* não repete sozinho */

    prov_fsm_claim_received(&f, 3 * S);
    CHECK(status_is(&f, PROV_ST_WIFI_OK, NULL)); /* antes lia o erro velho */
    CHECK(prov_fsm_next(&f, 3 * S) == PROV_ACT_CLAIM);
    CHECK(status_is(&f, PROV_ST_WIFI_OK, NULL));
    prov_fsm_claim_result(&f, CLAIM_OK, 4 * S);
    CHECK(status_is(&f, PROV_ST_CLOUD_BOUND, NULL));
}

static void test_new_claim_during_call_wins(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, false, 0, 0);
    prov_fsm_claim_received(&f, 0);
    prov_fsm_cred_recv(&f, 0);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 0) == PROV_ACT_CLAIM);
    prov_fsm_claim_received(&f, S);
    prov_fsm_claim_result(&f, CLAIM_EXPIRED, 2 * S);
    CHECK(status_is(&f, PROV_ST_WIFI_OK, NULL));
    CHECK(prov_fsm_next(&f, 2 * S) == PROV_ACT_CLAIM);
}

static void test_wifi_change_only(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, true, 300, 0);
    prov_fsm_cred_recv(&f, S);
    prov_fsm_wifi_fail(&f, true);
    CHECK(status_is(&f, PROV_ST_WIFI_AUTH_FAIL, NULL));
    CHECK(prov_fsm_next(&f, 2 * S) == PROV_ACT_NONE);
    CHECK(!prov_fsm_keep_new_wifi(&f)); /* senha errada: volta a rede antiga */
    CHECK(prov_fsm_next(&f, 400 * S) == PROV_ACT_EXIT_TIMEOUT);

    prov_fsm_cred_recv(&f, 401 * S);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 402 * S) == PROV_ACT_NONE);
    CHECK(status_is(&f, PROV_ST_CLOUD_BOUND, NULL));
    CHECK(prov_fsm_keep_new_wifi(&f));
}

static void test_failed_claim_never_becomes_bound(void)
{
    /* Já vinculado, o app pediu outro vínculo e o servidor recusou: uma
     * reconexão do Wi-Fi não pode virar "vinculado" com a credencial antiga. */
    prov_fsm_t f;
    prov_fsm_init(&f, true, 300, 0);
    prov_fsm_claim_received(&f, 0);
    prov_fsm_cred_recv(&f, 0);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 0) == PROV_ACT_CLAIM);
    prov_fsm_claim_result(&f, CLAIM_ALREADY_CLAIMED, S);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 2 * S) == PROV_ACT_NONE);
    CHECK(status_is(&f, PROV_ST_ERROR, "ALREADY_CLAIMED"));
}

static void test_deadline_applies_with_wifi_connected(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, true, 300, 0);
    prov_fsm_claim_received(&f, 100 * S);
    prov_fsm_cred_recv(&f, 100 * S);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 101 * S) == PROV_ACT_CLAIM);
    CHECK(prov_fsm_next(&f, 900 * S) == PROV_ACT_NONE); /* chamada em andamento */
    prov_fsm_claim_result(&f, CLAIM_NO_INTERNET, 110 * S);
    CHECK(prov_fsm_next(&f, 409 * S) == PROV_ACT_NONE); /* o uso renova o prazo */
    CHECK(prov_fsm_next(&f, 411 * S) == PROV_ACT_EXIT_TIMEOUT);
    CHECK(!prov_fsm_keep_new_wifi(&f)); /* rede sem internet: volta a antiga */
}

static void test_refused_claim_keeps_working_wifi(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, true, 300, 0);
    prov_fsm_claim_received(&f, 0);
    prov_fsm_cred_recv(&f, 0);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 0) == PROV_ACT_CLAIM);
    prov_fsm_claim_result(&f, CLAIM_EXPIRED, S);
    CHECK(prov_fsm_keep_new_wifi(&f)); /* o servidor respondeu: a rede é boa */
}

static void test_change_network_after_no_internet(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, false, 0, 0);
    prov_fsm_claim_received(&f, 0);
    prov_fsm_cred_recv(&f, 0);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 0) == PROV_ACT_CLAIM);
    /* O app troca a rede com a chamada ainda em andamento. */
    prov_fsm_wifi_reset(&f, S);
    prov_fsm_claim_received(&f, S);
    prov_fsm_cred_recv(&f, 2 * S);
    prov_fsm_claim_result(&f, CLAIM_NO_INTERNET, 3 * S);
    CHECK(status_is(&f, PROV_ST_CONNECTING_WIFI, NULL)); /* erro da rede velha ignorado */
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 4 * S) == PROV_ACT_CLAIM);
}

static void test_claim_ok_while_network_changes(void)
{
    prov_fsm_t f;
    prov_fsm_init(&f, false, 0, 0);
    prov_fsm_claim_received(&f, 0);
    prov_fsm_cred_recv(&f, 0);
    prov_fsm_wifi_ok(&f);
    CHECK(prov_fsm_next(&f, 0) == PROV_ACT_CLAIM);
    prov_fsm_cred_recv(&f, S);
    prov_fsm_claim_result(&f, CLAIM_OK, 2 * S);
    CHECK(status_is(&f, PROV_ST_CONNECTING_WIFI, NULL)); /* a rede nova ainda não provou nada */
    prov_fsm_wifi_ok(&f);
    prov_fsm_next(&f, 3 * S);
    CHECK(status_is(&f, PROV_ST_CLOUD_BOUND, NULL));
}

static void test_http_mapping(void)
{
    CHECK(claim_result_from_http(200) == CLAIM_OK);
    CHECK(claim_result_from_http(400) == CLAIM_REJECTED);
    CHECK(claim_result_from_http(401) == CLAIM_REJECTED);
    CHECK(claim_result_from_http(403) == CLAIM_NOT_VERIFIED);
    CHECK(claim_result_from_http(409) == CLAIM_ALREADY_CLAIMED);
    CHECK(claim_result_from_http(410) == CLAIM_EXPIRED);
    CHECK(claim_result_from_http(429) == CLAIM_NO_INTERNET);
    CHECK(claim_result_from_http(503) == CLAIM_NO_INTERNET);
    CHECK(claim_result_from_http(-1) == CLAIM_NO_INTERNET);
    CHECK(strcmp(claim_result_str(CLAIM_NOT_VERIFIED), "DEVICE_NOT_VERIFIED") == 0);
}

int main(void)
{
    RUN_TEST(test_first_pairing);
    RUN_TEST(test_bound_exits_even_if_app_vanishes);
    RUN_TEST(test_retry_does_not_see_old_error);
    RUN_TEST(test_new_claim_during_call_wins);
    RUN_TEST(test_wifi_change_only);
    RUN_TEST(test_failed_claim_never_becomes_bound);
    RUN_TEST(test_deadline_applies_with_wifi_connected);
    RUN_TEST(test_refused_claim_keeps_working_wifi);
    RUN_TEST(test_change_network_after_no_internet);
    RUN_TEST(test_claim_ok_while_network_changes);
    RUN_TEST(test_http_mapping);
    TEST_REPORT();
}
