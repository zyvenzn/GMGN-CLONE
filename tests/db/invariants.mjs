// Invarian keuangan yang HARUS selalu benar, apa pun yang terjadi. Mengembalikan jumlah pelanggaran.
export async function checkInvariants(pool) {
  const q = async (sql) => Number((await pool.query(sql)).rows[0].n);
  return {
    // saldo available == jumlah ledger
    balance_vs_ledger: await q(`
      select count(*) n from public.rift_balances b
       where b.available <> coalesce((select sum(l.amount) from public.rift_ledger_entries l
                                       where l.account_id = b.account_id and l.asset = b.asset), 0)`),
    // balance_after pada ledger terakhir == saldo
    last_balance_after: await q(`
      select count(*) n from public.rift_balances b
       where exists (select 1 from public.rift_ledger_entries l where l.account_id = b.account_id)
         and b.available <> (select l.balance_after from public.rift_ledger_entries l
                              where l.account_id = b.account_id order by l.id desc limit 1)`),
    // jumlah ledger per trade == net trade (buy: -gross, sell: gross - fee)
    trade_vs_ledger: await q(`
      select count(*) n from public.rift_trades t
       where (select coalesce(sum(l.amount), 0) from public.rift_ledger_entries l where l.trade_id = t.id) <> t.net_usdc`),
    // qty posisi == sum(buy) - sum(sell)
    position_vs_trades: await q(`
      select count(*) n from public.rift_positions p
       where p.qty <> coalesce((select sum(case t.side when 'buy' then t.qty else -t.qty end)
                                  from public.rift_trades t
                                 where t.account_id = p.account_id and t.token_no = p.token_no), 0)`),
    // tepat satu welcome_bonus per akun yang sudah terinisialisasi, dan nilainya 1.000
    welcome_exactly_once: await q(`
      select count(*) n from public.rift_accounts a
       where a.initialized_at is not null
         and (select count(*) from public.rift_ledger_entries l where l.account_id = a.id and l.entry_type = 'welcome_bonus') <> 1`),
    welcome_amount: await q(`
      select count(*) n from public.rift_ledger_entries l where l.entry_type = 'welcome_bonus' and l.amount <> 1000`),
    negative_balance: await q(`select count(*) n from public.rift_balances where available < 0 or reserved < 0`),
  };
}

export function assertInvariants(assert, v) {
  for (const [k, n] of Object.entries(v)) assert.equal(n, 0, `invarian ${k} dilanggar (${n})`);
}
