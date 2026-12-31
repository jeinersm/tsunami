create schema testkit;
create function testkit.complete_profile() returns trigger language plpgsql as $$
begin
  update public.profiles set
    first_name = case when first_name = '' then 'Test' else first_name end,
    last_name = case when last_name = '' then 'Player' else last_name end,
    phone = coalesce(phone, '4155550100'), birthday = coalesce(birthday, date '1990-01-01'),
    gender = coalesce(gender, 'Prefer not to answer'), pronouns = coalesce(pronouns, 'Prefer not to answer'),
    address_line1 = coalesce(address_line1, '1 Test St'), city = coalesce(city, 'San Francisco'),
    region = coalesce(region, 'CA'), postcode = coalesce(postcode, '94124'), country = coalesce(country,
      'United States'),
    emergency_name = coalesce(emergency_name, 'Pat Test'), emergency_relationship = coalesce(emergency_relationship,
      'Friend'),
    emergency_phone = coalesce(emergency_phone, '4155550101'),
    usaw_number = coalesce(usaw_number, '123456'), usaw_expires = coalesce(usaw_expires, date '2099-12-31'),
    profile_confirmed_at = coalesce(profile_confirmed_at, now())
  where id = new.id;
  insert into public.agreement_acceptances (user_id, agreement_id)
    select new.id, id from public.current_agreements where kind in ('usa_water_polo', 'payment') on conflict do nothing;
  return null;
end $$;
create trigger zz_test_complete_profile after insert on public.profiles for each row execute function
  testkit.complete_profile();
