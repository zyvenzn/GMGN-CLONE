-- RIFT — pasar simulasi DETERMINISTIK.
--
-- Harga token adalah fungsi murni dari (nomor token, waktu). Klien (js/market.js) memakai rumus
-- yang SAMA untuk menggambar chart, tetapi harga eksekusi selalu dihitung ulang di server di sini.
-- Klien tidak pernah mengirim harga eksekusi. Paritas JS/SQL dijaga oleh tests/market-parity.test.mjs.
--
-- Token n lahir pada: market_epoch + n * market_spawn_sec (detik epoch).
-- Konstanta rumus (amplitudo, frekuensi, dst.) sengaja ditulis di kode, bukan di config.

create function rift_private.now_epoch() returns double precision
language sql volatile as $$
  select extract(epoch from clock_timestamp())::double precision
$$;

create function rift_private.cfg(p_key text) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare
  v numeric;
begin
  select c.value into v from public.rift_config c where c.key = p_key;
  if v is null then
    raise exception 'config_missing: %', p_key using errcode = 'P0001';
  end if;
  return v;
end $$;

-- Pseudo-acak deterministik [0,1) dari (n, k): Lehmer/Park-Miller, semua bilangan bulat < 2^53.
create function rift_private.mkt_u(p_n bigint, p_k integer) returns double precision
language plpgsql immutable set search_path = '' as $$
declare
  x bigint;
begin
  x := ((p_n % 2147483647) * 7919 + p_k::bigint * 104729 + 1) % 2147483647;
  x := (x * 48271) % 2147483647;
  x := (x * 69621) % 2147483647;
  x := (x * 48271) % 2147483647;
  return x::double precision / 2147483647.0;
end $$;

create function rift_private.mkt_birth(p_n bigint) returns double precision
language sql stable set search_path = '' as $$
  select rift_private.cfg('market_epoch')::double precision
       + p_n::double precision * rift_private.cfg('market_spawn_sec')::double precision
$$;

-- Nomor token terbaru yang sudah lahir pada waktu p_at (detik epoch).
create function rift_private.latest_token_no(p_at double precision) returns bigint
language sql stable set search_path = '' as $$
  select floor((p_at - rift_private.cfg('market_epoch')::double precision)
               / rift_private.cfg('market_spawn_sec')::double precision)::bigint
$$;

-- Market cap (USD) token n pada waktu p_at; NULL bila token belum lahir.
create function rift_private.token_mc(p_n bigint, p_at double precision) returns double precision
language plpgsql stable set search_path = '' as $$
declare
  tau    constant double precision := 6.283185307179586;
  age    double precision;
  logm   double precision;
  rug_at double precision;
begin
  age := p_at - rift_private.mkt_birth(p_n);
  if age < 0 then
    return null;
  end if;

  logm := ln(3200 + 3300 * rift_private.mkt_u(p_n, 0))
        + (-0.004 + 0.014 * rift_private.mkt_u(p_n, 10)) * least(age, 400)
        + (0.10 + 0.25 * rift_private.mkt_u(p_n, 1))
            * sin((0.05 + 0.15 * rift_private.mkt_u(p_n, 2)) * age + tau * rift_private.mkt_u(p_n, 3))
        + (0.03 + 0.08 * rift_private.mkt_u(p_n, 4))
            * sin((0.4 + 1.2 * rift_private.mkt_u(p_n, 5)) * age + tau * rift_private.mkt_u(p_n, 6))
        + (0.01 + 0.03 * rift_private.mkt_u(p_n, 7))
            * sin((2 + 4 * rift_private.mkt_u(p_n, 8)) * age + tau * rift_private.mkt_u(p_n, 9));

  -- rug pull: ~16% token dumping tajam setelah rug_at
  if rift_private.mkt_u(p_n, 11) < 0.16 then
    rug_at := 60 + 440 * rift_private.mkt_u(p_n, 12);
    if age > rug_at then
      logm := logm - 2.5 * (1 - exp(-(age - rug_at) / 8));
    end if;
  end if;

  return greatest(600::double precision, exp(logm));
end $$;

-- Sedang dalam jendela dump rug pull (20 detik pertama)? Jual ditolak selama itu.
create function rift_private.token_is_dumping(p_n bigint, p_at double precision) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  age    double precision := p_at - rift_private.mkt_birth(p_n);
  rug_at double precision;
begin
  if rift_private.mkt_u(p_n, 11) >= 0.16 then
    return false;
  end if;
  rug_at := 60 + 440 * rift_private.mkt_u(p_n, 12);
  return age > rug_at and age < rug_at + 20;
end $$;

-- Pajak token (basis poin): 0,10% / 0,25% / 0,30% / 1,25% / 1,25% / 0,55%
create function rift_private.token_tax_bps(p_n bigint) returns integer
language sql immutable set search_path = '' as $$
  select (array[10, 25, 30, 125, 125, 55])[1 + floor(rift_private.mkt_u(p_n, 13) * 6)::int]
$$;

-- Likuiditas simulasi (USD) untuk menghitung price impact.
create function rift_private.liq_usd(p_mc numeric) returns numeric
language sql stable set search_path = '' as $$
  select p_mc * case when p_mc >= rift_private.cfg('grad_cap_usd') then 0.2 else 0.34 end + 1500
$$;
