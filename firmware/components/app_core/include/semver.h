/*
 * Comparação de versões semânticas (MAJOR.MINOR.PATCH[-pre][+build]) para OTA.
 * Pré-lançamento é menor que a versão final (1.0.0-beta < 1.0.0); metadados
 * de build são ignorados.
 */
#ifndef SEMVER_H
#define SEMVER_H

#ifdef __cplusplus
extern "C" {
#endif

/** Devolve 0 e grava em *cmp -1 (a<b), 0 (a==b) ou 1 (a>b); -1 se alguma versão for inválida. */
int semver_compare(const char *a, const char *b, int *cmp);

#ifdef __cplusplus
}
#endif

#endif /* SEMVER_H */
