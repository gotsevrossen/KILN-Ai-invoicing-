-- Downloaded languages: KILN's language files live in a public, read-only folder.
--   * Anyone can download a file from /storage/v1/object/public/app-languages/<name>.
--   * No storage.objects rules exist for this bucket, so the app's keys (anon, signed in) can't add,
--     change or delete anything; files are put there only with the server's own key.
--   * JSON only, 300000 bytes at most per file.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-languages', 'app-languages', true, 300000, array['application/json'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
