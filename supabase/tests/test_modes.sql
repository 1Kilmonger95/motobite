-- MotoBite · Pruebas de modos de entrega, cupos y lectura en línea (ejecutar después de 005).
-- Termina con el error "PRUEBAS OK ..." a propósito (revierte todo).
do $$
declare
  c2 uuid; con uuid; cb uuid; coff uuid; c5 uuid;
  h text; r jsonb; res uuid; dev uuid; i int;
  hx constant text := '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  tok record; v_denied boolean;
begin
  -- ===== Varios teléfonos por enlace (2 cupos) =====
  insert into public.chips (name, description, drive_url, max_devices)
  values ('Dos cupos','x','https://drive.google.com/file/d/ABC123/view', 2) returning id into c2;
  h := encode(sha256('modo-a'::bytea),'hex');
  perform public.issue_activation_token(c2, h, now() + interval '1 day', null);

  r := public.reserve_activation(h, null, 900); res := (r->>'reservation_id')::uuid;
  r := public.confirm_activation(h, res, 'instalacion-aaaa-0001', 'Tel A', 'local');
  assert (r->>'ok')::boolean, 'M1: el 1.er teléfono debía activar';
  assert (select status from public.activation_tokens where token_hash = h) = 'pending', 'M2: con un cupo libre el enlace sigue disponible';
  r := public.get_activation_status(h);
  assert (r->>'slots_left')::int = 1 and r->>'status' = 'pending', 'M3: debía quedar 1 cupo';

  r := public.reserve_activation(h, null, 900); res := (r->>'reservation_id')::uuid;
  assert (r->>'ok')::boolean, 'M4: el 2.º teléfono debía poder reservar';
  r := public.confirm_activation(h, res, 'instalacion-bbbb-0002', 'Tel B', 'local');
  assert (r->>'ok')::boolean, 'M5: el 2.º teléfono debía activar';
  assert (select status from public.activation_tokens where token_hash = h) = 'activated', 'M6: al llenarse los cupos el enlace se consume';
  r := public.reserve_activation(h, null, 900);
  assert r->>'code' = 'consumed', 'M7: el 3.er teléfono debía recibir "consumed"';
  r := public.confirm_activation(h, gen_random_uuid(), 'instalacion-aaaa-0001', 'Tel A', 'local');
  assert r->>'code' = 'already_confirmed', 'M8: el reintento del 1.er teléfono es idempotente';

  select id into dev from public.device_activations where installation_id = 'instalacion-aaaa-0001';
  r := public.release_device(dev);
  assert (r->>'ok')::boolean and (r->>'link_reopened')::boolean, 'M9: liberar un cupo reabre el enlace';
  assert (select status from public.activation_tokens where token_hash = h) = 'pending', 'M10: enlace otra vez disponible';
  r := public.release_device(dev);
  assert r->>'code' = 'already_released', 'M11: liberar dos veces no hace nada';
  r := public.reserve_activation(h, null, 900); res := (r->>'reservation_id')::uuid;
  r := public.confirm_activation(h, res, 'instalacion-cccc-0003', 'Tel C', 'local');
  assert (r->>'ok')::boolean, 'M12: un teléfono nuevo ocupa el cupo liberado';
  assert (select count(*) from public.device_activations where status = 'active' and chip_id = c2) = 2, 'M13: 2 teléfonos activos';

  -- una configuración por teléfono no puede duplicarse
  begin
    insert into public.device_activations (chip_id, activation_token_id, installation_id, source_type)
    select c2, id, 'instalacion-cccc-0003', 'local' from public.activation_tokens where token_hash = h;
    assert false, 'M14: no debía permitir el mismo teléfono dos veces activo';
  exception when unique_violation then null; end;

  -- reemitir el enlace marca a todos como reemplazados
  perform public.issue_activation_token(c2, encode(sha256('modo-a2'::bytea),'hex'), now() + interval '1 day', null);
  assert (select count(*) from public.device_activations where status = 'active' and chip_id = c2) = 0, 'M15';

  -- ===== Solo en línea =====
  insert into public.chips (name, description, drive_url, drive_file_id, delivery_mode)
  values ('Solo línea','d','https://drive.google.com/file/d/ONLINE12345/view','ONLINE12345','online') returning id into con;
  h := encode(sha256('modo-o'::bytea),'hex');
  perform public.issue_activation_token(con, h, now() + interval '1 day', null);
  r := public.open_online(h);
  assert (r->>'ok')::boolean and r->>'drive_file_id' = 'ONLINE12345', 'O1: debía abrir en línea';
  r := public.reserve_activation(h, null, 900);
  assert r->>'code' = 'online_only', 'O2: un chip solo en línea no se guarda';
  r := public.get_activation_status(h);
  assert r->>'delivery_mode' = 'online' and (r->>'online_available')::boolean, 'O3: el estado indica lectura en línea';
  for i in 1..5 loop r := public.open_online(h); assert (r->>'ok')::boolean, 'O4: se puede abrir cuantas veces se quiera'; end loop;
  assert (select status from public.activation_tokens where token_hash = h) = 'pending', 'O5: abrir en línea NO consume el enlace';

  -- ===== Ambas =====
  insert into public.chips (name, description, drive_url, drive_file_id, delivery_mode, max_devices)
  values ('Ambas','d','https://drive.google.com/file/d/BOTH1234567/view','BOTH1234567','both',1) returning id into cb;
  h := encode(sha256('modo-b'::bytea),'hex');
  perform public.issue_activation_token(cb, h, now() + interval '1 day', null);
  r := public.get_activation_status(h);
  assert r->>'delivery_mode' = 'both' and (r->>'slots_left')::int = 1 and (r->>'online_available')::boolean, 'B1';
  r := public.reserve_activation(h, null, 900); res := (r->>'reservation_id')::uuid;
  r := public.confirm_activation(h, res, 'instalacion-dddd-0004', 'Tel D', 'local');
  assert (select status from public.activation_tokens where token_hash = h) = 'activated', 'B2: cupo lleno';
  r := public.get_activation_status(h);
  assert r->>'status' = 'activated' and (r->>'online_available')::boolean and (r->>'slots_left')::int = 0 and r->>'name' = 'Ambas', 'B3: lleno pero aún se ofrece leer en línea';
  r := public.open_online(h);
  assert (r->>'ok')::boolean, 'B4: con cupos llenos igual se puede leer en línea';

  -- ===== Solo guardar =====
  insert into public.chips (name, description, drive_url) values ('Solo guardar','d','https://drive.google.com/file/d/ABC123/view') returning id into coff;
  h := encode(sha256('modo-s'::bytea),'hex');
  perform public.issue_activation_token(coff, h, now() + interval '1 day', null);
  r := public.open_online(h);
  assert r->>'code' = 'offline_only', 'S1: un chip solo para guardar no se lee en línea';
  r := public.get_activation_status(h);
  assert coalesce((r->>'online_available')::boolean, false) = false, 'S2: solo guardar no ofrece lectura en línea';

  -- ===== Enlaces revocados / vencidos / chip desactivado en línea =====
  h := encode(sha256('modo-o'::bytea),'hex');
  update public.activation_tokens set status = 'revoked' where token_hash = h;
  assert public.open_online(h)->>'code' = 'revoked', 'X1: revocado no abre';
  h := encode(sha256('modo-b'::bytea),'hex');
  update public.activation_tokens set expires_at = now() - interval '1 minute' where token_hash = h;
  assert public.open_online(h)->>'code' = 'expired', 'X2: vencido no abre';
  assert coalesce((public.get_activation_status(h)->>'online_available')::boolean, false) = false, 'X3: vencido no ofrece lectura en línea';
  update public.activation_tokens set expires_at = now() + interval '1 day' where token_hash = h;
  update public.chips set active = false where id = cb;
  assert public.open_online(h)->>'code' = 'chip_inactive', 'X4: chip desactivado no abre';

  -- ===== Aumentar los cupos reabre el enlace vigente (pero no revive enlaces viejos) =====
  insert into public.chips (name, description, drive_url) values ('Aumentar','d','https://drive.google.com/file/d/ABC123/view') returning id into c5;
  h := encode(sha256('modo-t1'::bytea),'hex');
  perform public.issue_activation_token(c5, h, now() + interval '1 day', null);
  r := public.reserve_activation(h, null, 900); res := (r->>'reservation_id')::uuid;
  perform public.confirm_activation(h, res, 'instalacion-eeee-0005', 'Tel E', 'local');
  assert (select status from public.activation_tokens where token_hash = h) = 'activated', 'T1';
  update public.chips set max_devices = 2 where id = c5;
  assert (select status from public.activation_tokens where token_hash = h) = 'pending', 'T2: más cupos reabren el enlace';
  -- enlace viejo (sin teléfonos activos tras reemitir) no debe revivir
  r := public.reserve_activation(h, null, 900); res := (r->>'reservation_id')::uuid;
  perform public.confirm_activation(h, res, 'instalacion-ffff-0006', 'Tel F', 'local');
  assert (select status from public.activation_tokens where token_hash = h) = 'activated', 'T3: lleno con 2';
  perform public.issue_activation_token(c5, encode(sha256('modo-t2'::bytea),'hex'), now() + interval '1 day', null);
  update public.chips set max_devices = 5 where id = c5;
  assert (select status from public.activation_tokens where token_hash = h) = 'activated', 'T4: un enlace viejo no revive';
  assert (select status from public.activation_tokens where token_hash = encode(sha256('modo-t2'::bytea),'hex')) = 'pending', 'T5: el enlace nuevo sigue vigente';

  -- ===== Restricciones y permisos =====
  begin insert into public.chips (name, description, drive_url, delivery_mode) values ('x','x','https://drive.google.com/a','otro'); assert false, 'C1';
  exception when check_violation then null; end;
  begin insert into public.chips (name, description, drive_url, max_devices) values ('x','x','https://drive.google.com/a', 11); assert false, 'C2';
  exception when check_violation then null; end;
  v_denied := false;
  begin execute 'set local role authenticated'; perform public.release_device(gen_random_uuid());
  exception when insufficient_privilege then v_denied := true; end;
  execute 'reset role'; assert v_denied, 'P1: authenticated no ejecuta release_device';
  v_denied := false;
  begin execute 'set local role anon'; perform public.open_online(hx);
  exception when insufficient_privilege then v_denied := true; end;
  execute 'reset role'; assert v_denied, 'P2: anon no ejecuta open_online';

  raise exception 'PRUEBAS OK: todas las verificaciones de modos, cupos y lectura en línea pasaron (se revirtió todo)';
end $$;
