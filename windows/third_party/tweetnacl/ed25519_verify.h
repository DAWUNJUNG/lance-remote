#pragma once
#ifdef __cplusplus
extern "C" {
#endif
/* signed_message is the 64-byte signature followed by the message; scratch holds `length` bytes.
 * Returns 1 only for a valid signature. */
int tr_ed25519_verify(const unsigned char *signed_message, unsigned long long length,
                      unsigned char *scratch, const unsigned char public_key[32]);
#ifdef __cplusplus
}
#endif
