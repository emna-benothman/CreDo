import React, { useDeferredValue, useState } from "react";

import { useAccounts, useRefreshAll, useTransactions } from "@/api/queries";
import { CATEGORY } from "@/features/wallet/labels";
import { TransactionRow } from "@/features/wallet/TransactionRow";
import { monthRange } from "@/lib/format";
import { useMe } from "@/session/SessionContext";
import { Button, Chips, Empty, Field, Query, Screen } from "@/ui/components";

export default function Activity() {
  const me = useMe();
  const accounts = useAccounts();
  const refresh = useRefreshAll();
  const [owner, setOwner] = useState(me.id);
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState("all");
  const [category, setCategory] = useState("all");
  const [limit, setLimit] = useState(20);
  const q = useDeferredValue(search.trim());

  const params = new URLSearchParams({ owner, limit: String(limit) });
  if (q) params.set("q", q);
  if (category !== "all") params.set("category", category);
  if (period !== "all") {
    const range = monthRange(Number(period));
    params.set("from", range.from);
    params.set("to", range.to);
  }
  const list = useTransactions(params.toString());
  const months = [0, 1, 2].map((back) => ({ value: String(back), label: monthRange(back).label }));

  return (
    <Screen title="Activité" onRefresh={() => void refresh()}>
      {(accounts.data?.length ?? 0) > 1 && (
        <Chips value={owner} onChange={setOwner} options={accounts.data!.map((a) => ({ value: a.owner_id, label: a.own ? "Moi" : a.owner }))} />
      )}
      <Field label="Rechercher" value={search} onChangeText={setSearch} placeholder="Nom, motif ou référence" autoCorrect={false} />
      <Chips value={period} onChange={setPeriod} options={[{ value: "all", label: "Toutes" }, ...months]} />
      <Chips value={category} onChange={setCategory} options={[{ value: "all", label: "Tout" }, ...Object.entries(CATEGORY).map(([value, label]) => ({ value, label }))]} />
      <Query query={list}>
        {(data) => (
          <>
            {data.results.map((t) => <TransactionRow key={t.id} item={t} />)}
            {data.results.length === 0 && <Empty text="Aucune opération trouvée. Modifiez la recherche ou les filtres." />}
            {data.next_offset !== null && limit < 50 && <Button label="Voir plus" variant="soft" onPress={() => setLimit(50)} />}
          </>
        )}
      </Query>
    </Screen>
  );
}
