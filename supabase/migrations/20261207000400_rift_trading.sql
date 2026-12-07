-- RIFT — mesin trading simulasi (server = otoritas).
--
-- Model biaya (semua USDC, NUMERIC, dihitung di server):
--   BUY  : fee    = gross * trade_fee_bps / 10000
--          invest = gross - fee
--          imp    = min(0,9, invest / (likuiditas * 1,6));  exec = mid * (1 + imp/2)
--          tax    = invest * tax_bps(token) / 10000        (pajak token simulasi, mengurangi qty)
--          qty    = trunc((invest - tax) / exec, 12)
--   SELL : value  = qty * exec,  exec = mid * (1 - imp/2),  imp = min(0,9, qty*mid / (likuiditas*1,6))
--          tax    = value * tax_bps / 10000;  gross = value - tax
--          fee    = gross * trade_fee_bps / 10000;  net = gross - fee
-- Harga mid selalu dari rift_private.token_mc() pada waktu server. Klien hanya boleh mengirim
-- p_expected_mc + p_max_slippage_bps sebagai BATAS slippage (membatasi, bukan menentukan harga).
--
-- Konkurensi: setiap trade mengunci baris saldo akun (FOR UPDATE) -> semua trade satu akun
-- berjalan serial. Idempotensi: UNIQUE (account_id, idempotency_key); permintaan ulang dengan
-- kunci sama mengembalikan trade yang sama tanpa eksekusi ulang.

create function rift_private.validate_idem(p_key text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_key is null or char_length(p_key) < 8 or char_length(p_key) > 100
     or p_key !~ '^[A-Za-z0-9_.:-]+$' then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
end $$;

create function rift_private.trade_json(t public.rift_trades) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'token_no', t.token_no, 'side', t.side, 'qty', t.qty,
    'mid_price', t.mid_price, 'exec_price', t.exec_price, 'mc', t.mc_at_exec,
    'gross', t.gross_usdc, 'tax', t.tax_usdc, 'fee', t.fee_usdc, 'net', t.net_usdc,
    'realized_pnl', t.realized_pnl, 'created_at', t.created_at)
$$;

-- ---------------------------------------------------------------------------
create function public.rift_server_time() returns double precision
language sql volatile security definer set search_path = '' as $$
  select rift_private.now_epoch()
$$;

-- ---------------------------------------------------------------------------
create function public.rift_get_state() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_acct       public.rift_accounts;
  v_avail      numeric;
  v_reserved   numeric;
  v_now        double precision := rift_private.now_epoch();
  v_supply     numeric := rift_private.cfg('token_supply');
  v_positions  jsonb;
  v_value      numeric;
  v_realized   numeric;
  v_unrealized numeric;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  select * into v_acct from public.rift_accounts a where a.user_id = v_uid;
  if not found then
    raise exception 'account_not_found' using errcode = 'P0001';
  end if;
  select b.available, b.reserved into v_avail, v_reserved
    from public.rift_balances b where b.account_id = v_acct.id and b.asset = 'USDC';

  with pos as (
    select p.*, rift_private.token_mc(p.token_no, v_now) as mc_d
      from public.rift_positions p where p.account_id = v_acct.id
  ), calc as (
    select pos.*,
           case when pos.qty > 0
                then round(pos.qty * (round(coalesce(pos.mc_d, 0)::numeric, 6) / v_supply), 12)
                else 0 end as value
      from pos
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'token_no', token_no, 'qty', qty, 'cost_basis', cost_basis,
           'avg_entry_price', avg_entry_price, 'realized_pnl', realized_pnl,
           'bought_usdc', bought_usdc, 'sold_usdc', sold_usdc,
           'buys', buys, 'sells', sells, 'fees_paid', fees_paid,
           'opened_at', opened_at, 'last_trade_at', last_trade_at,
           'mark_mc', round(coalesce(mc_d, 0)::numeric, 6), 'value', value,
           'unrealized_pnl', case when qty > 0 then value - cost_basis else 0 end
         ) order by last_trade_at desc), '[]'::jsonb),
         coalesce(sum(value), 0),
         coalesce(sum(realized_pnl), 0),
         coalesce(sum(case when qty > 0 then value - cost_basis else 0 end), 0)
    into v_positions, v_value, v_realized, v_unrealized
    from calc;

  return jsonb_build_object(
    'account', jsonb_build_object('id', v_acct.id, 'status', v_acct.status,
                                  'initialized_at', v_acct.initialized_at),
    'balance', jsonb_build_object('asset', 'USDC', 'available', v_avail, 'reserved', v_reserved),
    'positions', v_positions,
    'totals', jsonb_build_object(
      'positions_value', v_value, 'equity', v_avail + v_reserved + v_value,
      'realized_pnl', v_realized, 'unrealized_pnl', v_unrealized,
      'total_pnl', v_realized + v_unrealized),
    'server_time', v_now,
    'config', jsonb_build_object(
      'starting_balance_usdc', rift_private.cfg('starting_balance_usdc'),
      'trade_fee_bps', rift_private.cfg('trade_fee_bps'),
      'min_trade_usdc', rift_private.cfg('min_trade_usdc'),
      'token_supply', v_supply,
      'grad_cap_usd', rift_private.cfg('grad_cap_usd'),
      'market_epoch', rift_private.cfg('market_epoch'),
      'market_spawn_sec', rift_private.cfg('market_spawn_sec'),
      'market_window', rift_private.cfg('market_window'))
  );
end $$;

-- ---------------------------------------------------------------------------
create function public.rift_buy(
  p_token_no        bigint,
  p_usdc            numeric,
  p_idempotency_key text,
  p_expected_mc     numeric default null,
  p_max_slippage_bps integer default 3000
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_acct     uuid;
  v_status   text;
  v_avail    numeric;
  v_exist    public.rift_trades;
  v_fee_bps  numeric := rift_private.cfg('trade_fee_bps');
  v_supply   numeric := rift_private.cfg('token_supply');
  v_min      numeric := rift_private.cfg('min_trade_usdc');
  v_max      numeric := rift_private.cfg('max_trade_usdc');
  v_limit    integer := rift_private.cfg('trade_rate_limit_per_10s')::integer;
  v_recent   integer;
  v_now      double precision;
  v_mc_d     double precision;
  v_mc       numeric;
  v_mid      numeric;
  v_liq      numeric;
  v_fee      numeric;
  v_invest   numeric;
  v_imp      numeric;
  v_exec     numeric;
  v_tax_bps  integer;
  v_tax      numeric;
  v_qty      numeric;
  v_trade_id uuid := gen_random_uuid();
  v_new_av   numeric;
  v_exp_px   numeric;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  perform rift_private.validate_idem(p_idempotency_key);
  if p_token_no is null or p_token_no < 0 then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  if p_usdc is null or not (p_usdc >= v_min and p_usdc <= v_max) or p_usdc <> round(p_usdc, 6) then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_max_slippage_bps is null or p_max_slippage_bps < 0 or p_max_slippage_bps > 10000 then
    raise exception 'invalid_slippage' using errcode = 'P0001';
  end if;
  if p_expected_mc is not null and not (p_expected_mc > 0 and p_expected_mc < 1e15) then
    raise exception 'invalid_slippage' using errcode = 'P0001';
  end if;

  select a.id, a.status into v_acct, v_status from public.rift_accounts a where a.user_id = v_uid;
  if v_acct is null then
    raise exception 'account_not_found' using errcode = 'P0001';
  end if;
  if v_status <> 'active' then
    raise exception 'account_suspended' using errcode = 'P0001';
  end if;

  -- kunci saldo akun: serialisasi semua trade akun ini
  select b.available into v_avail
    from public.rift_balances b where b.account_id = v_acct and b.asset = 'USDC' for update;
  if not found then
    raise exception 'account_not_found' using errcode = 'P0001';
  end if;

  -- permintaan ulang (idempoten)
  select * into v_exist from public.rift_trades t
   where t.account_id = v_acct and t.idempotency_key = p_idempotency_key;
  if found then
    if v_exist.side <> 'buy' or v_exist.token_no <> p_token_no or v_exist.gross_usdc <> p_usdc then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    return jsonb_build_object('ok', true, 'replayed', true,
      'trade', rift_private.trade_json(v_exist),
      'balance', jsonb_build_object('asset', 'USDC', 'available', v_avail));
  end if;

  select count(*) into v_recent from public.rift_trades t
   where t.account_id = v_acct and t.created_at > clock_timestamp() - interval '10 seconds';
  if v_recent >= v_limit then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  -- harga tepercaya dari server
  v_now  := rift_private.now_epoch();
  v_mc_d := rift_private.token_mc(p_token_no, v_now);
  if v_mc_d is null then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  v_mc  := round(v_mc_d::numeric, 6);
  v_mid := round(v_mc / v_supply, 18);
  v_liq := rift_private.liq_usd(v_mc);

  v_fee    := round(p_usdc * v_fee_bps / 10000, 12);
  v_invest := p_usdc - v_fee;
  v_imp    := least(0.9, v_invest / (v_liq * 1.6));
  v_exec   := round(v_mid * (1 + v_imp / 2), 18);

  if p_expected_mc is not null then
    v_exp_px := p_expected_mc / v_supply;
    if v_exec > v_exp_px * (1 + p_max_slippage_bps::numeric / 10000) then
      raise exception 'slippage_exceeded' using errcode = 'P0001';
    end if;
  end if;

  if v_avail < p_usdc then
    raise exception 'insufficient_balance' using errcode = 'P0001';
  end if;

  v_tax_bps := rift_private.token_tax_bps(p_token_no);
  v_tax     := round(v_invest * v_tax_bps / 10000, 12);
  v_qty     := trunc((v_invest - v_tax) / v_exec, 12);
  if v_qty <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  v_new_av := v_avail - p_usdc;
  update public.rift_balances b
     set available = v_new_av, updated_at = now()
   where b.account_id = v_acct and b.asset = 'USDC';

  insert into public.rift_trades
    (id, account_id, token_no, side, qty, mid_price, exec_price, mc_at_exec,
     gross_usdc, tax_usdc, fee_usdc, net_usdc, realized_pnl, idempotency_key)
  values
    (v_trade_id, v_acct, p_token_no, 'buy', v_qty, v_mid, v_exec, v_mc,
     p_usdc, v_tax, v_fee, -p_usdc, null, p_idempotency_key)
  returning * into v_exist;

  insert into public.rift_ledger_entries
    (account_id, asset, entry_type, amount, balance_after, trade_id, idempotency_key)
  values (v_acct, 'USDC', 'trade_buy', -v_invest, v_avail - v_invest, v_trade_id,
          p_idempotency_key || ':principal');
  if v_fee > 0 then
    insert into public.rift_ledger_entries
      (account_id, asset, entry_type, amount, balance_after, trade_id, idempotency_key)
    values (v_acct, 'USDC', 'trade_fee', -v_fee, v_new_av, v_trade_id,
            p_idempotency_key || ':fee');
  end if;

  insert into public.rift_positions (account_id, token_no, qty, cost_basis, bought_usdc, buys, fees_paid)
  values (v_acct, p_token_no, v_qty, p_usdc, p_usdc, 1, v_fee)
  on conflict (account_id, token_no) do update set
    opened_at     = case when public.rift_positions.qty = 0 then now()
                         else public.rift_positions.opened_at end,
    qty           = public.rift_positions.qty + excluded.qty,
    cost_basis    = public.rift_positions.cost_basis + excluded.cost_basis,
    bought_usdc   = public.rift_positions.bought_usdc + excluded.bought_usdc,
    buys          = public.rift_positions.buys + 1,
    fees_paid     = public.rift_positions.fees_paid + excluded.fees_paid,
    last_trade_at = now();

  return jsonb_build_object('ok', true, 'replayed', false,
    'trade', rift_private.trade_json(v_exist),
    'balance', jsonb_build_object('asset', 'USDC', 'available', v_new_av));
end $$;

-- ---------------------------------------------------------------------------
-- Jual: kirim TEPAT SATU dari p_qty (jumlah token) atau p_pct (1..100 dari posisi).
create function public.rift_sell(
  p_token_no        bigint,
  p_qty             numeric,
  p_pct             numeric,
  p_idempotency_key text,
  p_expected_mc     numeric default null,
  p_max_slippage_bps integer default 3000
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_acct     uuid;
  v_status   text;
  v_avail    numeric;
  v_exist    public.rift_trades;
  v_fee_bps  numeric := rift_private.cfg('trade_fee_bps');
  v_supply   numeric := rift_private.cfg('token_supply');
  v_limit    integer := rift_private.cfg('trade_rate_limit_per_10s')::integer;
  v_recent   integer;
  v_pos_qty  numeric;
  v_pos_cost numeric;
  v_sell     numeric;
  v_now      double precision;
  v_mc_d     double precision;
  v_mc       numeric;
  v_mid      numeric;
  v_liq      numeric;
  v_imp      numeric;
  v_exec     numeric;
  v_tax_bps  integer;
  v_value    numeric;
  v_tax      numeric;
  v_gross    numeric;
  v_fee      numeric;
  v_net      numeric;
  v_cost_rel numeric;
  v_realized numeric;
  v_trade_id uuid := gen_random_uuid();
  v_new_av   numeric;
  v_exp_px   numeric;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  perform rift_private.validate_idem(p_idempotency_key);
  if p_token_no is null or p_token_no < 0 then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  if (p_qty is null) = (p_pct is null) then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_qty is not null and (not (p_qty > 0 and p_qty <= 1e15) or p_qty <> round(p_qty, 12)) then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_pct is not null and not (p_pct > 0 and p_pct <= 100) then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_max_slippage_bps is null or p_max_slippage_bps < 0 or p_max_slippage_bps > 10000 then
    raise exception 'invalid_slippage' using errcode = 'P0001';
  end if;
  if p_expected_mc is not null and not (p_expected_mc > 0 and p_expected_mc < 1e15) then
    raise exception 'invalid_slippage' using errcode = 'P0001';
  end if;

  select a.id, a.status into v_acct, v_status from public.rift_accounts a where a.user_id = v_uid;
  if v_acct is null then
    raise exception 'account_not_found' using errcode = 'P0001';
  end if;
  if v_status <> 'active' then
    raise exception 'account_suspended' using errcode = 'P0001';
  end if;

  select b.available into v_avail
    from public.rift_balances b where b.account_id = v_acct and b.asset = 'USDC' for update;
  if not found then
    raise exception 'account_not_found' using errcode = 'P0001';
  end if;

  select * into v_exist from public.rift_trades t
   where t.account_id = v_acct and t.idempotency_key = p_idempotency_key;
  if found then
    if v_exist.side <> 'sell' or v_exist.token_no <> p_token_no then
      raise exception 'idempotency_conflict' using errcode = 'P0001';
    end if;
    return jsonb_build_object('ok', true, 'replayed', true,
      'trade', rift_private.trade_json(v_exist),
      'balance', jsonb_build_object('asset', 'USDC', 'available', v_avail));
  end if;

  select count(*) into v_recent from public.rift_trades t
   where t.account_id = v_acct and t.created_at > clock_timestamp() - interval '10 seconds';
  if v_recent >= v_limit then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  select p.qty, p.cost_basis into v_pos_qty, v_pos_cost
    from public.rift_positions p
   where p.account_id = v_acct and p.token_no = p_token_no for update;
  if not found or v_pos_qty <= 0 then
    raise exception 'insufficient_quantity' using errcode = 'P0001';
  end if;

  if p_pct is not null then
    v_sell := case when p_pct = 100 then v_pos_qty else trunc(v_pos_qty * p_pct / 100, 12) end;
  else
    v_sell := p_qty;
  end if;
  if v_sell <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if v_sell > v_pos_qty then
    raise exception 'insufficient_quantity' using errcode = 'P0001';
  end if;

  v_now  := rift_private.now_epoch();
  v_mc_d := rift_private.token_mc(p_token_no, v_now);
  if v_mc_d is null then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  if rift_private.token_is_dumping(p_token_no, v_now) then
    raise exception 'rug_pull_in_progress' using errcode = 'P0001';
  end if;
  v_mc  := round(v_mc_d::numeric, 6);
  v_mid := round(v_mc / v_supply, 18);
  v_liq := rift_private.liq_usd(v_mc);

  v_imp  := least(0.9, (v_sell * v_mid) / (v_liq * 1.6));
  v_exec := round(v_mid * (1 - v_imp / 2), 18);

  if p_expected_mc is not null then
    v_exp_px := p_expected_mc / v_supply;
    if v_exec < v_exp_px * (1 - p_max_slippage_bps::numeric / 10000) then
      raise exception 'slippage_exceeded' using errcode = 'P0001';
    end if;
  end if;

  v_tax_bps := rift_private.token_tax_bps(p_token_no);
  v_value   := round(v_sell * v_exec, 12);
  v_tax     := round(v_value * v_tax_bps / 10000, 12);
  v_gross   := v_value - v_tax;
  v_fee     := round(v_gross * v_fee_bps / 10000, 12);
  v_net     := v_gross - v_fee;
  if v_gross <= 0 or v_net < 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  v_cost_rel := case when v_sell = v_pos_qty then v_pos_cost
                     else least(v_pos_cost, round(v_pos_cost * v_sell / v_pos_qty, 12)) end;
  v_realized := v_net - v_cost_rel;
  v_new_av   := v_avail + v_net;

  update public.rift_balances b
     set available = v_new_av, updated_at = now()
   where b.account_id = v_acct and b.asset = 'USDC';

  insert into public.rift_trades
    (id, account_id, token_no, side, qty, mid_price, exec_price, mc_at_exec,
     gross_usdc, tax_usdc, fee_usdc, net_usdc, realized_pnl, idempotency_key)
  values
    (v_trade_id, v_acct, p_token_no, 'sell', v_sell, v_mid, v_exec, v_mc,
     v_gross, v_tax, v_fee, v_net, v_realized, p_idempotency_key)
  returning * into v_exist;

  insert into public.rift_ledger_entries
    (account_id, asset, entry_type, amount, balance_after, trade_id, idempotency_key)
  values (v_acct, 'USDC', 'trade_sell', v_gross, v_avail + v_gross, v_trade_id,
          p_idempotency_key || ':principal');
  if v_fee > 0 then
    insert into public.rift_ledger_entries
      (account_id, asset, entry_type, amount, balance_after, trade_id, idempotency_key)
    values (v_acct, 'USDC', 'trade_fee', -v_fee, v_new_av, v_trade_id,
            p_idempotency_key || ':fee');
  end if;

  update public.rift_positions p
     set qty           = p.qty - v_sell,
         cost_basis    = case when p.qty - v_sell = 0 then 0 else p.cost_basis - v_cost_rel end,
         realized_pnl  = p.realized_pnl + v_realized,
         sold_usdc     = p.sold_usdc + v_net,
         sells         = p.sells + 1,
         fees_paid     = p.fees_paid + v_fee,
         last_trade_at = now()
   where p.account_id = v_acct and p.token_no = p_token_no;

  return jsonb_build_object('ok', true, 'replayed', false,
    'trade', rift_private.trade_json(v_exist),
    'balance', jsonb_build_object('asset', 'USDC', 'available', v_new_av));
end $$;

-- ---------------------------------------------------------------------------
-- Hak akses: hanya pengguna login yang boleh memanggil RPC publik; anon tidak.
-- ---------------------------------------------------------------------------
revoke all on function public.rift_server_time()                                          from public, anon, authenticated;
revoke all on function public.rift_get_state()                                            from public, anon, authenticated;
revoke all on function public.rift_ensure_account()                                       from public, anon, authenticated;
revoke all on function public.rift_buy(bigint, numeric, text, numeric, integer)           from public, anon, authenticated;
revoke all on function public.rift_sell(bigint, numeric, numeric, text, numeric, integer) from public, anon, authenticated;

grant execute on function public.rift_server_time()                                          to authenticated;
grant execute on function public.rift_get_state()                                            to authenticated;
grant execute on function public.rift_ensure_account()                                       to authenticated;
grant execute on function public.rift_buy(bigint, numeric, text, numeric, integer)           to authenticated;
grant execute on function public.rift_sell(bigint, numeric, numeric, text, numeric, integer) to authenticated;

-- Fungsi internal tidak boleh bisa dieksekusi siapa pun selain owner (default PUBLIC bersifat implisit).
revoke all on all functions in schema rift_private from public, anon, authenticated;
