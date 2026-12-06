// ** Packages **
import type { Transaction } from "sequelize";

// ** Models **
import { OrderingKey } from "@/db/models/ordering-key.model";

// ** Types **
import type { BigIntString } from "@/db/types/event.types";
import type { Columns } from "@/db/types/model.types";

// Returns the next sequence number for (user, key) and moves the counter on by one.
// Call inside the publish transaction: the row stays locked (FOR UPDATE) until commit,
// so two publishes for the same key get 1 then 2, never the same number.
// shortcut: 3 round trips (find-or-create, lock, increment); one INSERT ... ON CONFLICT DO UPDATE ... RETURNING
// would do it in 1 but needs SQL text, which this project keeps out. Revisit if ordered publishes get hot.
export const takeNextSeq = async (params: {
  userId: string;
  orderingKey: string;
  transaction: Transaction;
}): Promise<BigIntString> => {
  const { userId, orderingKey, transaction } = params;
  const where = { user_id: userId, ordering_key: orderingKey };

  // findOrCreate copes with two first publishes of a new key racing (it retries the find).
  await OrderingKey.findOrCreate({
    attributes: ["user_id", "ordering_key"] satisfies Columns<OrderingKey>,
    where,
    defaults: where,
    transaction,
  });

  const row = await OrderingKey.findOne({
    attributes: [
      "user_id",
      "ordering_key",
      "next_seq",
    ] satisfies Columns<OrderingKey>,
    where,
    lock: true,
    transaction,
  });
  if (!row)
    throw new Error(
      `Ordering key row missing after findOrCreate: ${orderingKey}`,
    );

  const seq = row.next_seq;
  await row.increment("next_seq", { transaction });
  return seq;
};
