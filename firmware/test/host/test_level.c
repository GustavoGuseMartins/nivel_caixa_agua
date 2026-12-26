#include "sp_level.h"
#include "test_harness.h"

static const sp_calibration_t CAL = {.d_empty_mm = 1000, .d_full_mm = 200};

static void test_level_midpoints(void)
{
    float pct;
    CHECK(sp_level_pct(&CAL, 1000.0f, &pct) == SP_OK);
    CHECK_NEAR(pct, 0.0, 1e-4);
    CHECK(sp_level_pct(&CAL, 200.0f, &pct) == SP_OK);
    CHECK_NEAR(pct, 100.0, 1e-4);
    CHECK(sp_level_pct(&CAL, 600.0f, &pct) == SP_OK);
    CHECK_NEAR(pct, 50.0, 1e-4);
    CHECK(sp_level_pct(&CAL, 800.0f, &pct) == SP_OK);
    CHECK_NEAR(pct, 25.0, 1e-4);
    CHECK(sp_level_pct(&CAL, 400.0f, &pct) == SP_OK);
    CHECK_NEAR(pct, 75.0, 1e-4);
}

static void test_level_clamp(void)
{
    float pct;
    CHECK(sp_level_pct(&CAL, 1050.0f, &pct) == SP_OK); /* abaixo do vazio, na margem */
    CHECK_NEAR(pct, 0.0, 1e-4);
    CHECK(sp_level_pct(&CAL, 100.0f, &pct) == SP_OK);  /* acima do cheio */
    CHECK_NEAR(pct, 100.0, 1e-4);
}

static void test_echo_beyond_empty_has_no_level(void)
{
    float pct = -1.0f, l = -1.0f;
    CHECK(sp_level_pct(&CAL, 1051.0f, &pct) == SP_ERR_BEYOND_EMPTY);
    CHECK(sp_level_pct(&CAL, 1400.0f, &pct) == SP_ERR_BEYOND_EMPTY);
    CHECK(pct == -1.0f);
    sp_geometry_t g = {.type = SP_GEOM_CYLINDER, .a_mm = 1000};
    CHECK(sp_volume_liters(&CAL, &g, 1400.0f, &l) == SP_ERR_BEYOND_EMPTY);
    CHECK(l == -1.0f);
    /* Caixa funda: 5 % passa do piso de 50 mm. */
    sp_calibration_t deep = {.d_empty_mm = 3000, .d_full_mm = 300};
    CHECK_NEAR(sp_max_distance_mm(&deep), 3150.0, 0.01);
    CHECK_NEAR(sp_max_distance_mm(&CAL), 1050.0, 0.01);
}

static void test_calibration_validation(void)
{
    sp_calibration_t short_span = {.d_empty_mm = 299, .d_full_mm = 200};
    sp_calibration_t span_ok = {.d_empty_mm = 300, .d_full_mm = 200};
    CHECK(sp_calibration_validate(&short_span) == SP_ERR_INVALID_CALIBRATION);
    CHECK(sp_calibration_validate(&span_ok) == SP_OK);
    sp_calibration_t inverted = {.d_empty_mm = 200, .d_full_mm = 1000};
    sp_calibration_t equal = {.d_empty_mm = 500, .d_full_mm = 500};
    sp_calibration_t too_close = {.d_empty_mm = 1000, .d_full_mm = 49};
    sp_calibration_t min_ok = {.d_empty_mm = 1000, .d_full_mm = 50};
    sp_calibration_t too_far = {.d_empty_mm = 4501, .d_full_mm = 300};
    float pct = -1.0f;

    CHECK(sp_calibration_validate(&inverted) == SP_ERR_INVALID_CALIBRATION);
    CHECK(sp_calibration_validate(&equal) == SP_ERR_INVALID_CALIBRATION);
    CHECK(sp_calibration_validate(&too_close) == SP_ERR_INVALID_CALIBRATION);
    CHECK(sp_calibration_validate(&min_ok) == SP_OK);
    CHECK(sp_calibration_validate(&too_far) == SP_ERR_INVALID_CALIBRATION);
    CHECK(sp_calibration_validate(NULL) == SP_ERR_INVALID_ARG);

    CHECK(sp_level_pct(&inverted, 500.0f, &pct) == SP_ERR_INVALID_CALIBRATION);
    CHECK(pct == -1.0f); /* saída não é tocada em erro */
}

static void test_volume_cylinder(void)
{
    sp_geometry_t g = {.type = SP_GEOM_CYLINDER, .a_mm = 1000};
    float l;
    /* Cilindro de 1 m de diâmetro, altura útil 0,8 m: pi*0,25*0,8 m³ = 628,3 L */
    CHECK(sp_volume_liters(&CAL, &g, 200.0f, &l) == SP_OK);
    CHECK_NEAR(l, 628.32, 0.5);
    CHECK(sp_volume_liters(&CAL, &g, 600.0f, &l) == SP_OK);
    CHECK_NEAR(l, 314.16, 0.5);
    CHECK(sp_volume_liters(&CAL, &g, 1040.0f, &l) == SP_OK);
    CHECK_NEAR(l, 0.0, 1e-3);
}

static void test_volume_rectangular(void)
{
    sp_geometry_t g = {.type = SP_GEOM_RECTANGULAR, .a_mm = 1000, .b_mm = 1500};
    float l;
    CHECK(sp_volume_liters(&CAL, &g, 600.0f, &l) == SP_OK); /* h = 0,4 m */
    CHECK_NEAR(l, 600.0, 0.5);
}

static void test_volume_frustum(void)
{
    /* Caixa cônica típica: fundo 950 mm, topo útil 1230 mm, altura útil 800 mm. */
    sp_geometry_t g = {.type = SP_GEOM_FRUSTUM, .a_mm = 950, .b_mm = 1230};
    float full, half;
    CHECK(sp_volume_liters(&CAL, &g, 200.0f, &full) == SP_OK);
    /* V = pi*h/3*(R² + R*r + r²), R=0,615, r=0,475, h=0,8 -> 750,6 L */
    CHECK_NEAR(full, 750.6, 1.0);
    CHECK(sp_volume_liters(&CAL, &g, 600.0f, &half) == SP_OK);
    /* Metade da altura tem MENOS da metade do volume (base mais estreita). */
    CHECK(half < full / 2.0f);
    CHECK_NEAR(half, 327.4, 1.0);

    /* Tronco com diâmetros iguais = cilindro. */
    sp_geometry_t fc = {.type = SP_GEOM_FRUSTUM, .a_mm = 1000, .b_mm = 1000};
    sp_geometry_t cy = {.type = SP_GEOM_CYLINDER, .a_mm = 1000};
    float a, b;
    sp_volume_liters(&CAL, &fc, 450.0f, &a);
    sp_volume_liters(&CAL, &cy, 450.0f, &b);
    CHECK_NEAR(a, b, 0.1);
}

static void test_volume_invalid_geometry(void)
{
    float l;
    sp_geometry_t none = {.type = SP_GEOM_NONE};
    sp_geometry_t bad = {.type = SP_GEOM_FRUSTUM, .a_mm = 900, .b_mm = 0};
    CHECK(sp_volume_liters(&CAL, &none, 500.0f, &l) == SP_ERR_INVALID_GEOMETRY);
    CHECK(sp_volume_liters(&CAL, &bad, 500.0f, &l) == SP_ERR_INVALID_GEOMETRY);
}

int main(void)
{
    RUN_TEST(test_level_midpoints);
    RUN_TEST(test_level_clamp);
    RUN_TEST(test_echo_beyond_empty_has_no_level);
    RUN_TEST(test_calibration_validation);
    RUN_TEST(test_volume_cylinder);
    RUN_TEST(test_volume_rectangular);
    RUN_TEST(test_volume_frustum);
    RUN_TEST(test_volume_invalid_geometry);
    TEST_REPORT();
}
