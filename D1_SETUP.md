# CloudMusic D1 music storage

Music files are stored in D1 only. To stay below D1's 2,000,000-byte maximum BLOB/row size, each audio file is split into 1,000,000-byte BLOB rows and streamed back chunk-by-chunk with HTTP Range support. No R2 bucket is used.

## One-time Cloudflare setup

1. Create a D1 database: `npx wrangler d1 create cloudmusic-music`.
2. Copy the returned database ID into `wrangler.jsonc` under `d1_databases[0].database_id` (replace the setup placeholder).
3. Apply the schema: `npx wrangler d1 migrations apply cloudmusic-music --remote`.
4. Set an upload/delete admin secret: `npx wrangler secret put MUSIC_ADMIN_TOKEN --name cloudmusic-app`.
5. Deploy the Worker: `npx wrangler deploy`.

The music listing and playback endpoints are public to the app; uploads require the secret. Enter the same secret in the music library upload panel. The browser keeps it only in session storage.

## Storage limits

Cloudflare currently limits each D1 BLOB or row to 2 MB. This implementation uses 1 MB chunks and caps an individual upload at 95 MiB (the Workers Free request-body limit is 100 MB). D1's current database-size limit is 500 MB on Free and 10 GB on Paid; the account-wide included storage limits and daily query quotas also apply. Large music libraries will fill D1 much faster than object storage, and D1 is not optimized for media delivery.

Existing video/gallery Drive endpoints and Audius discovery remain separate and unchanged. Only the personal music library is moved from Google Drive to D1.
