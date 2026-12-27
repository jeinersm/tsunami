#!/usr/bin/env bash
# A tiny nightly-format archive for PR checks. All data and the passphrase are synthetic.
set -euo pipefail
umask 077
archive=${1:?Pass the path for the encrypted fixture}
: "${BACKUP_PASSPHRASE:?Set a synthetic passphrase}"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/gpg"
printf 'create role tsunami_restore_fixture nologin superuser;\n' > "$work/roles.sql"
cat > "$work/schema.sql" <<'SQL'
do $ownership$
begin
  if current_user <> 'postgres' then raise exception 'App schema must restore as postgres'; end if;
end
$ownership$;
create schema teamup;
create function public.handle_new_user() returns trigger language plpgsql as $$ begin return new; end $$;
create function public.on_auth_user_staff_invite() returns trigger language plpgsql as $$
begin return new; end $$;
create function teamup.on_auth_user() returns trigger language plpgsql as $$ begin return new; end $$;
create function public.expire_holds() returns int language sql as $$ select 0 $$;
create function public.queue_membership_reminders() returns int language sql as $$ select 0 $$;
create function public.request_money_check() returns int language sql as $$ select 0 $$;
create function public.request_push_send() returns int language sql as $$ select 0 $$;
create function public.request_refund_send() returns int language sql as $$ select 0 $$;
SQL
{
  printf 'COPY auth.users (id, email) FROM stdin;\n'
  printf '00000000-0000-0000-0000-000000000001\tbackup-fixture@example.invalid\n'
  printf '\\.\n'
  for table in public.{profiles,settings,practices,signups,payments,memberships,credits,account_credit} \
    teamup.{customers,attendances,invoices}; do
    printf 'create table %s (id int primary key);\n' "$table" >> "$work/schema.sql"
    printf 'COPY %s (id) FROM stdin;\n1\n\\.\n' "$table"
  done
} > "$work/data.sql"

tar -C "$work" -czf - roles.sql schema.sql data.sql |
  gpg --homedir "$work/gpg" --batch --quiet --pinentry-mode loopback --passphrase-fd 3 \
    --symmetric --cipher-algo AES256 -o "$archive" 3<<<"$BACKUP_PASSPHRASE"
