export interface WalletRow {
  balance_micro_usd: string;
  credited_micro_usd: string | null;
  frozen_micro_usd: string;
  frozen_raw_capacity_micro_usd: string;
  is_active: boolean;
  last_synced_at: Date | null;
  openrouter_key_id: string | null;
  raw_added_micro_usd: string | null;
  raw_capacity_micro_usd: string;
  usage_log_cost_micro_usd: string | null;
  user_id: string;
}

export const walletTotalsQuery = (filterByUser: boolean) => `
        SELECT w.user_id,
               w.balance_micro_usd,
               w.raw_capacity_micro_usd,
               w.frozen_micro_usd,
               w.frozen_raw_capacity_micro_usd,
               w.is_active,
               w.openrouter_key_id,
               w.last_synced_at,
               t.credited_micro_usd,
               t.raw_added_micro_usd,
               u.usage_log_cost_micro_usd
        FROM user_wallets w
        LEFT JOIN (
          SELECT user_id,
                 SUM(amount_micro_usd) FILTER (WHERE type NOT IN ('personal_freeze', 'personal_unfreeze')) AS credited_micro_usd,
                 SUM(COALESCE((metadata->>'rawCapacityAddedMicroUsd')::bigint, 0)
                   - COALESCE((metadata->>'rawCapacityRemovedMicroUsd')::bigint, 0))
                   AS raw_added_micro_usd
          FROM wallet_transactions
          WHERE user_id IS NOT NULL AND org_id IS NULL
          GROUP BY user_id
        ) t ON t.user_id = w.user_id
        LEFT JOIN (
          SELECT user_id, SUM(cost_micro_usd) AS usage_log_cost_micro_usd
          FROM usage_logs
          WHERE user_id IS NOT NULL
          GROUP BY user_id
        ) u ON u.user_id = w.user_id
        ${filterByUser ? 'WHERE w.user_id = $1' : ''}
        ORDER BY w.balance_micro_usd DESC
      `;

export const walletBreaches = (rows: WalletRow[]) => {
  const inv2 = rows.filter(
    (r) =>
      BigInt(r.raw_capacity_micro_usd) + BigInt(r.frozen_raw_capacity_micro_usd) !==
      BigInt(r.raw_added_micro_usd ?? 0),
  );
  const inv3 = rows.filter(
    (r) =>
      BigInt(r.balance_micro_usd) + BigInt(r.frozen_micro_usd) !==
      BigInt(r.credited_micro_usd ?? 0),
  );
  return { inv2, inv3 };
};
