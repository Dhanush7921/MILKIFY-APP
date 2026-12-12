# MILKIFY V0.1 — Security model

- **Users**: Supabase Auth, verified email required. The backend validates every access token against Supabase and caches results for 60 s. No table is reachable from browsers (RLS enabled, anon/authenticated privileges revoked); the backend uses a dedicated least-privilege Postgres role.
- **Authorisation**: per-device roles (viewer < operator < engineer) plus admins; enforced in the API and in the MQTT broker on every publish/subscribe.
- **Devices**: each device has a random secret (scrypt-hashed in the DB, shown once). Revocation flips `revoked` and disconnects the device immediately; re-registration rotates the secret.
- **Transport**: HTTPS/WSS only (TLS terminated by Render). The firmware pins public root CAs (ISRG X1/X2, DigiCert G2, GTS R1/R4). BLE requires LE Secure Connections, MITM passkey and bonding; writes need an encrypted, authenticated link; Wi-Fi credentials, secrets and clock sync are accepted over BLE only.
- **Replay / abuse**: unique 128-bit command IDs, TTL expiry, duplicate rejection on the device, broker token-bucket and device rate limits (5 cmd/s per link), API rate limit 120 req/min, input validation with zod (app, broker, API) and on the device.
- **Fail-safe**: STOP is always accepted; abnormal resets (panic, watchdog, brown-out) latch a fault instead of resuming; outputs default OFF; hard runtime ceilings; the physical E-stop must cut actuator power in hardware.
- **Secrets**: none are committed. Runtime secrets live in Render environment variables and GitHub Actions secrets. The Supabase publishable key and URL are public by design.
