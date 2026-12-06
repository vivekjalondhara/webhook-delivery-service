// ** Packages **
import type { Transaction } from "sequelize";

// ** Models **
import { Notification } from "@/db/models/notification.model";

// ** Types **
import type { Columns } from "@/db/types/model.types";
import type { NewNotification } from "@/db/types/notification.types";

export const createNotification = (params: {
  values: NewNotification;
  transaction?: Transaction;
}): Promise<Notification> => {
  const { values, transaction } = params;
  return Notification.create(values, { transaction });
};

// Newest first. Uses notifications_user_created.
export const listNotifications = (params: {
  userId: string;
  limit: number;
}): Promise<Notification[]> => {
  const { userId, limit } = params;
  const attributes = [
    "id",
    "endpoint_id",
    "type",
    "message",
    "created_at",
  ] satisfies Columns<Notification>;
  return Notification.findAll({
    attributes,
    where: { user_id: userId },
    order: [["created_at", "DESC"]],
    limit,
  });
};
