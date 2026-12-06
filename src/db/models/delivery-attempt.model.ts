// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { BelongsTo, Column, CreatedAt, DeletedAt, ForeignKey, Model, Table, UpdatedAt } from 'sequelize-typescript';

// ** Models **
import { Delivery } from './delivery.model';
import { Endpoint } from './endpoint.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

// ** Types **
import type { ErrorClass } from '@/db/types/delivery.types';

// One row per HTTP try. Append-only: written once, never updated.
// endpoint_id is a copy so AI diagnosis reads an endpoint's recent tries without a join.
@Table({ tableName: 'delivery_attempts', paranoid: true })
export class DeliveryAttempt extends Model<InferAttributes<DeliveryAttempt>, InferCreationAttributes<DeliveryAttempt>> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @ForeignKey(() => Delivery)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare delivery_id: string;

  @ForeignKey(() => Endpoint)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare endpoint_id: string;

  @Column({ type: DataTypes.INTEGER, allowNull: false })
  declare attempt_no: number;

  @Column({ type: DataTypes.DATE, allowNull: false })
  declare started_at: Date;

  @Column({ type: DataTypes.INTEGER, allowNull: false })
  declare duration_ms: number;

  // null when no HTTP response came back (timeout, DNS, refused connection...).
  @Column(DataTypes.INTEGER)
  declare status_code: number | null;

  // null on success.
  @Column(DataTypes.STRING(30))
  declare error_class: ErrorClass | null;

  // First ~512 characters of the response, secrets masked.
  @Column(DataTypes.TEXT)
  declare response_snippet: string | null;

  @BelongsTo(() => Delivery, { foreignKey: 'delivery_id' })
  declare delivery?: NonAttribute<Delivery>;

  @BelongsTo(() => Endpoint, { foreignKey: 'endpoint_id' })
  declare endpoint?: NonAttribute<Endpoint>;

  @CreatedAt
  declare created_at: CreationOptional<Date>;

  @UpdatedAt
  declare updated_at: CreationOptional<Date>;

  @DeletedAt
  declare deleted_at: CreationOptional<Date | null>;

  // null = made or changed by the system (seeder, publisher, worker), not a user.
  @Column(DataTypes.UUID)
  declare created_by: CreationOptional<string | null>;

  @Column(DataTypes.UUID)
  declare updated_by: CreationOptional<string | null>;
}
