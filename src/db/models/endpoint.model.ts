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
import { Delivery } from './delivery.model';
import { DeliveryAttempt } from './delivery-attempt.model';
import { Notification } from './notification.model';
import { EndpointEventType } from './endpoint-event-type.model';
import { EndpointSecret } from './endpoint-secret.model';
import { User } from './user.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

// ** Types **
import type { EndpointStatus } from '@/db/types/endpoint.types';

// paranoid: delete sets deleted_at, so old events and deliveries keep their endpoint.
@Table({ tableName: 'endpoints', paranoid: true })
export class Endpoint extends Model<InferAttributes<Endpoint>, InferCreationAttributes<Endpoint>> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @ForeignKey(() => User)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare user_id: string;

  @Column({ type: DataTypes.TEXT, allowNull: false })
  declare url: string;

  @Column(DataTypes.STRING(255))
  declare description: string | null;

  @Column({ type: DataTypes.STRING(20), allowNull: false, defaultValue: 'active' })
  declare status: CreationOptional<EndpointStatus>;

  // Health, written by the workers (see endpoint-health.service).
  @Column({ type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 })
  declare consecutive_failures: CreationOptional<number>;

  @Column(DataTypes.DATE)
  declare failing_since: Date | null;

  @Column(DataTypes.DATE)
  declare circuit_open_until: Date | null;

  @Column(DataTypes.DATE)
  declare circuit_probe_until: Date | null;

  @Column(DataTypes.STRING(255))
  declare disabled_reason: string | null;

  @BelongsTo(() => User, { foreignKey: 'user_id' })
  declare user?: NonAttribute<User>;

  @HasMany(() => EndpointEventType, { foreignKey: 'endpoint_id' })
  declare event_types?: NonAttribute<EndpointEventType[]>;

  @HasMany(() => EndpointSecret, { foreignKey: 'endpoint_id' })
  declare secrets?: NonAttribute<EndpointSecret[]>;

  @HasMany(() => Delivery, { foreignKey: 'endpoint_id' })
  declare deliveries?: NonAttribute<Delivery[]>;

  @HasMany(() => DeliveryAttempt, { foreignKey: 'endpoint_id' })
  declare attempts?: NonAttribute<DeliveryAttempt[]>;

  @HasMany(() => Notification, { foreignKey: 'endpoint_id' })
  declare notifications?: NonAttribute<Notification[]>;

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
