#include "recovery.h"

bool recovery_due(const recovery_cfg_t *cfg, const recovery_input_t *in)
{
    if (!cfg || !in || in->busy || in->wifi_down_s == 0) {
        return false;
    }
    uint32_t limit = in->came_from_recovery ? cfg->retry_after_s : cfg->first_after_s;
    return limit > 0 && in->wifi_down_s >= limit;
}
