-- RIFT Phase 4 — perbaikan bug engine harga (Critical): rift_private.token_mc melempar "value out of range: underflow" untuk token rug yang
-- berumur lebih dari ±1,7 jam setelah rug (exp(-(age-rug_at)/8) di bawah batas double). Akibatnya rift_get_state (seluruh akun yang memegang
-- token itu), jual/beli token itu, chart, dan market_activity gagal. Secara matematis (1 - exp(-x)) sudah tepat 1,0 untuk x > ~37 dalam
-- double, jadi membatasi eksponen pada 700 TIDAK mengubah nilai harga mana pun (identik dengan mirror JS Math.exp yang mengembalikan 0).
create or replace function rift_private.token_mc(p_n bigint, p_at double precision) returns double precision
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
      logm := logm - 2.5 * (1 - exp(-least((age - rug_at) / 8, 700)));
    end if;
  end if;

  return greatest(600::double precision, exp(logm));
end $$;
