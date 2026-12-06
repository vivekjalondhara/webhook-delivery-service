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
import { EventType } from './event-type.model';
import { User } from './user.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

// ** Types **
import type { BigIntString } from '@/db/types/event.types';

// A message a publisher sent for one user. Never changed after insert.
// created_at is when it was accepted: the 24-hour delivery clock starts here.
@Table({ tableName: 'events', paranoid: true })
export class Event extends Model<InferAttributes<Event>, InferCreationAttributes<Event>> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @ForeignKey(() => User)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare user_id: string;

  @ForeignKey(() => EventType)
  @Column({ type: DataTypes.STRING(100), allowNull: false })
  declare event_type: string;

  @Column({ type: DataTypes.JSONB, allowNull: false })
  declare payload: unknown;

  // sha256 of the payload: tells a true retry apart from a reused key with a different payload.
  @Column({ type: DataTypes.CHAR(64), allowNull: false })
  declare payload_hash: string;

  @Column({ type: DataTypes.STRING(255), allowNull: false })
  declare idempotency_key: string;

  @Column(DataTypes.STRING(255))
  declare ordering_key: string | null;

  @Column(DataTypes.BIGINT)
  declare ordering_seq: BigIntString | null;

  @BelongsTo(() => User, { foreignKey: 'user_id' })
  declare user?: NonAttribute<User>;

  // The column event_type holds the name, so the related row is "type".
  @BelongsTo(() => EventType, { foreignKey: 'event_type', targetKey: 'name' })
  declare type?: NonAttribute<EventType>;

  @HasMany(() => Delivery, { foreignKey: 'event_id' })
  declare deliveries?: NonAttribute<Delivery[]>;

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
