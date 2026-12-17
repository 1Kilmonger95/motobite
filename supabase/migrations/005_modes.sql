-- MotoBite · Modo de entrega por chip, varios teléfonos por enlace y lectura en línea
-- Ejecutar completo en Supabase > SQL Editor, DESPUÉS de 001 a 004.

-- ============ 1) Columnas nuevas en chips ============
alter table public.chips
  add column if not exists delivery_mode text not null default 'offline'
    check (delivery_mode in ('offline','online','both')),
  add column if not exists max_devices int not null default 1
    check (max_devices between 1 and 10);
-- offline: el cliente guarda el PDF en su teléfono (hasta max_devices teléfonos por enlace)
-- online : solo lectura en línea (sin guardar); el enlace no se consume
-- both   : el cliente elige entre guardar en el teléfono o leer en línea

-- ============ 2) Varios dispositivos por enlace ============
alter table public.device_activations drop constraint if exists device_activations_activation_token_id_key;
create unique index if not exists device_activations_active_unique
  on public.device_activations (activation_token_id, installation_id) where status = 'active';

-- ============ 3) Estado del enlace (con modo y cupos) ============
create or replace function public.get_activation_status(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.activation_tokens%rowtype;
  c public.chips%rowtype;
  v_status text;
  v_used int;
  v_online boolean;
begin
  select * into t from public.activation_tokens where token_hash = p_token_hash;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  select * into c from public.chips where id = t.chip_id;

  v_status := case
    when t.status in ('pending','reserved') and t.expires_at <= now() then 'expired'
    when t.status = 'reserved' and t.reserved_until <= now() then 'pending'
    else t.status end;

  select count(*) into v_used from public.device_activations
   where activation_token_id = t.id and status = 'active';
  v_online := c.delivery_mode in ('online','both')
              and v_status in ('pending','reserved','activated')
              and t.expires_at > now();

  if v_status in ('pending','reserved') or v_online then
    return jsonb_build_object('ok', true, 'status', v_status, 'name', c.name,
      'description', c.description, 'expires_at', t.expires_at, 'chip_active', c.active,
      'delivery_mode', c.delivery_mode,
      'slots_left', greatest(0, c.max_devices - v_used),
      'online_available', v_online and c.active);
  end if;
  return jsonb_build_object('ok', true, 'status', v_status);
end;
$$;

-- ============ 4) Reserva (un chip solo en línea no se guarda) ============
create or replace function public.reserve_activation(
  p_token_hash text, p_reservation_id uuid default null, p_ttl_seconds int default 900
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.activation_tokens%rowtype;
  c public.chips%rowtype;
  v_res uuid;
  v_until timestamptz;
begin
  if p_ttl_seconds is null or p_ttl_seconds < 60 or p_ttl_seconds > 3600 then
    return jsonb_build_object('ok', false, 'code', 'invalid_input');
  end if;

  select * into t from public.activation_tokens where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if t.status = 'revoked' then return jsonb_build_object('ok', false, 'code', 'revoked'); end if;
  if t.status = 'activated' then return jsonb_build_object('ok', false, 'code', 'consumed'); end if;
  if t.status = 'expired' or t.expires_at <= now() then
    if t.status <> 'expired' then
      update public.activation_tokens set status = 'expired', reserved_until = null where id = t.id;
    end if;
    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;

  select * into c from public.chips where id = t.chip_id;
  if not c.active then return jsonb_build_object('ok', false, 'code', 'chip_inactive'); end if;
  if c.delivery_mode = 'online' then return jsonb_build_object('ok', false, 'code', 'online_only'); end if;

  if t.status = 'reserved' and t.reserved_until > now() then
    if p_reservation_id is not null and p_reservation_id = t.reservation_id then
      v_res := t.reservation_id;
    else
      return jsonb_build_object('ok', false, 'code', 'reserved_by_other');
    end if;
  else
    v_res := gen_random_uuid();
  end if;

  v_until := now() + make_interval(secs => p_ttl_seconds);
  update public.activation_tokens
     set status = 'reserved', reservation_id = v_res, reserved_until = v_until
   where id = t.id;

  return jsonb_build_object('ok', true, 'reservation_id', v_res, 'reserved_until', v_until,
    'name', c.name, 'description', c.description,
    'drive_url', c.drive_url, 'drive_file_id', c.drive_file_id);
end;
$$;

-- ============ 5) Confirmación: el enlace se consume al llenarse los cupos ============
create or replace function public.confirm_activation(
  p_token_hash text, p_reservation_id uuid, p_installation_id text,
  p_device_label text, p_source_type text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.activation_tokens%rowtype;
  v_max int;
  v_used int;
begin
  if p_reservation_id is null
     or p_installation_id is null
     or char_length(p_installation_id) not between 16 and 128
     or coalesce(p_source_type, '') not in ('drive','local') then
    return jsonb_build_object('ok', false, 'code', 'invalid_input');
  end if;

  select * into t from public.activation_tokens where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if t.status = 'revoked' then return jsonb_build_object('ok', false, 'code', 'revoked'); end if;
  if t.status = 'expired' then return jsonb_build_object('ok', false, 'code', 'expired'); end if;

  -- Reintento del mismo dispositivo (por ejemplo, se perdió la respuesta de red): es idempotente.
  if exists (select 1 from public.device_activations
              where activation_token_id = t.id and installation_id = p_installation_id and status = 'active') then
    update public.device_activations set last_seen_at = now()
     where activation_token_id = t.id and installation_id = p_installation_id and status = 'active';
    return jsonb_build_object('ok', true, 'code', 'already_confirmed');
  end if;

  if t.status = 'activated' then return jsonb_build_object('ok', false, 'code', 'consumed'); end if;
  if t.status <> 'reserved' or t.reservation_id is distinct from p_reservation_id then
    return jsonb_build_object('ok', false, 'code', 'invalid_reservation');
  end if;
  if t.reserved_until <= now() then
    return jsonb_build_object('ok', false, 'code', 'reservation_expired');
  end if;

  insert into public.device_activations
    (chip_id, activation_token_id, installation_id, device_label, source_type)
  values
    (t.chip_id, t.id, p_installation_id, nullif(left(coalesce(p_device_label, ''), 80), ''), p_source_type);

  select max_devices into v_max from public.chips where id = t.chip_id;
  select count(*) into v_used from public.device_activations
   where activation_token_id = t.id and status = 'active';

  if v_used >= v_max then
    update public.activation_tokens
       set status = 'activated', consumed_at = now(), reserved_until = null where id = t.id;
  else  -- aún hay cupos: el enlace sigue disponible para otro teléfono
    update public.activation_tokens
       set status = 'pending', reservation_id = null, reserved_until = null where id = t.id;
  end if;
  return jsonb_build_object('ok', true, 'code', 'confirmed');
end;
$$;

-- ============ 6) Liberar el cupo de un teléfono (administrador) ============
create or replace function public.release_device(p_device_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.device_activations%rowtype;
  t public.activation_tokens%rowtype;
  c public.chips%rowtype;
  v_used int;
  v_reopened boolean := false;
begin
  select * into d from public.device_activations where id = p_device_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if d.status <> 'active' then return jsonb_build_object('ok', false, 'code', 'already_released'); end if;

  select * into t from public.activation_tokens where id = d.activation_token_id for update;
  select * into c from public.chips where id = d.chip_id;
  update public.device_activations set status = 'revoked' where id = d.id;

  if t.status = 'activated' and t.expires_at > now() and c.active then
    select count(*) into v_used from public.device_activations
     where activation_token_id = t.id and status = 'active';
    if v_used < c.max_devices then
      update public.activation_tokens
         set status = 'pending', consumed_at = null, reservation_id = null, reserved_until = null
       where id = t.id;
      v_reopened := true;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'link_reopened', v_reopened);
end;
$$;

-- Si se aumentan los cupos de un chip, el enlace vigente ya lleno vuelve a estar disponible.
create or replace function public.chips_reopen_on_more_slots()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.max_devices > old.max_devices then
    update public.activation_tokens t
       set status = 'pending', consumed_at = null, reservation_id = null, reserved_until = null
     where t.chip_id = new.id and t.status = 'activated' and t.expires_at > now()
       and (select count(*) from public.device_activations d
             where d.activation_token_id = t.id and d.status = 'active') between 1 and new.max_devices - 1;
  end if;
  return new;
end;
$$;
drop trigger if exists chips_reopen_on_more_slots on public.chips;
create trigger chips_reopen_on_more_slots
  after update of max_devices on public.chips
  for each row execute function public.chips_reopen_on_more_slots();

-- ============ 7) Lectura en línea (sin guardar) ============
create or replace function public.open_online(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.activation_tokens%rowtype;
  c public.chips%rowtype;
begin
  select * into t from public.activation_tokens where token_hash = p_token_hash;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if t.status = 'revoked' then return jsonb_build_object('ok', false, 'code', 'revoked'); end if;
  if t.status = 'expired' or t.expires_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;
  select * into c from public.chips where id = t.chip_id;
  if not c.active then return jsonb_build_object('ok', false, 'code', 'chip_inactive'); end if;
  if c.delivery_mode = 'offline' then return jsonb_build_object('ok', false, 'code', 'offline_only'); end if;
  return jsonb_build_object('ok', true, 'name', c.name, 'description', c.description,
    'drive_url', c.drive_url, 'drive_file_id', c.drive_file_id);
end;
$$;

-- ============ 8) Permisos: solo service_role ============
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('get_activation_status','reserve_activation','confirm_activation',
                         'release_device','open_online','chips_reopen_on_more_slots')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
