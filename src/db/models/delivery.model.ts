// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import {
  BelongsTo,
  Column,
  CreatedAt,
  DeletedAt,
  ForeignKey,
  HasMany,
  Model,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';

// ** Models **
import { DeliveryAttempt } from './delivery-attempt.model';
import { Endpoint } from './endpoint.model';
import { Event } from './event.model';
import { User } from './user.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

// ** Types **
import type { DeliveryStatus, ErrorClass } from '@/db/types/delivery.types';
import type { BigIntString } from '@/db/types/event.types';

// The job of sending one event to one endpoint. id is also sent as the webhook-id header.
// user_id, ordering_key and ordering_seq are copies (no join in worker queries); composite
// foreign keys in the migration keep them equal to the event's and endpoint's values.
@Table({ tableName: 'deliveries', paranoid: true })
export class Delivery extends Model<InferAttributes<Delivery>, InferCreationAttributes<Delivery>> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @ForeignKey(() => Event)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare event_id: string;

  @ForeignKey(() => Endpoint)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare endpoint_id: string;

  @ForeignKey(() => User)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare user_id: string;

  @Column(DataTypes.STRING(255))
  declare ordering_key: string | null;

  @Column(DataTypes.BIGINT)
  declare ordering_seq: BigIntString | null;

  @Column({ type: DataTypes.STRING(20), allowNull: false, defaultValue: 'pending' })
  declare status: CreationOptional<DeliveryStatus>;

  @Column({ type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 })
  declare attempt_count: CreationOptional<number>;

  @Column({ type: DataTypes.DATE, allowNull: false })
  declare next_attempt_at: Date;

  // event.created_at + 24h (configurable): no retry after this, the delivery becomes dead.
  @Column({ type: DataTypes.DATE, allowNull: false })
  declare expires_at: Date;

  // Lease: the worker holding it, and until when. A crashed worker's lease runs out.
  @Column(DataTypes.STRING(100))
  declare locked_by: string | null;

  @Column(DataTypes.DATE)
  declare locked_until: Date | null;

  @Column({ type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 })
  declare lease_version: CreationOptional<string>;

  @Column(DataTypes.STRING(30))
  declare last_error_class: ErrorClass | null;

  // Set on a manual re-send: the original delivery.
  @ForeignKey(() => Delivery)
  @Column(DataTypes.UUID)
  declare replayed_from: string | null;

  @Column(DataTypes.DATE)
  declare finished_at: Date | null;

  @BelongsTo(() => Event, { foreignKey: 'event_id' })
  declare event?: NonAttribute<Event>;

  @BelongsTo(() => Endpoint, { foreignKey: 'endpoint_id' })
  declare endpoint?: NonAttribute<Endpoint>;

  @BelongsTo(() => User, { foreignKey: 'user_id' })
  declare user?: NonAttribute<User>;

  @BelongsTo(() => Delivery, { foreignKey: 'replayed_from' })
  declare original?: NonAttribute<Delivery>;

  @HasMany(() => DeliveryAttempt, { foreignKey: 'delivery_id' })
  declare attempts?: NonAttribute<DeliveryAttempt[]>;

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
