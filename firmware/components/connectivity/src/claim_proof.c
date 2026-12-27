#include <stdio.h>
#include <string.h>

#include "claim.h"
#include "mbedtls/md.h"

esp_err_t claim_proof(const uint8_t key[STORAGE_CLAIM_KEY_LEN], const char *device_id,
                      const char *claim_token, char out[65])
{
    static const char PREFIX[] = "nivel-claim-v1\n";
    uint8_t mac[32];
    mbedtls_md_context_t ctx;
    mbedtls_md_init(&ctx);
    int err = mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1);
    err = err ? err : mbedtls_md_hmac_starts(&ctx, key, STORAGE_CLAIM_KEY_LEN);
    err = err ? err : mbedtls_md_hmac_update(&ctx, (const uint8_t *)PREFIX, sizeof(PREFIX) - 1);
    err = err ? err : mbedtls_md_hmac_update(&ctx, (const uint8_t *)device_id, strlen(device_id));
    err = err ? err : mbedtls_md_hmac_update(&ctx, (const uint8_t *)"\n", 1);
    err = err ? err : mbedtls_md_hmac_update(&ctx, (const uint8_t *)claim_token, strlen(claim_token));
    err = err ? err : mbedtls_md_hmac_finish(&ctx, mac);
    mbedtls_md_free(&ctx);
    if (err) {
        return ESP_FAIL;
    }
    for (size_t i = 0; i < sizeof(mac); i++) {
        snprintf(out + 2 * i, 3, "%02x", mac[i]);
    }
    return ESP_OK;
}
