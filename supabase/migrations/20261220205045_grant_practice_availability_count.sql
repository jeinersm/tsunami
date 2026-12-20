-- The booking-count view calls this helper with the reader's function privileges.
-- It returns only an aggregate. Leave the TeamUp schema and tables private.
grant execute on function teamup.reserved(uuid, text) to authenticated;
