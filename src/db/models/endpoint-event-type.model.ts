// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { BelongsTo, Column, CreatedAt, DeletedAt, ForeignKey, Model, Table, UpdatedAt } from 'sequelize-typescript';

// ** Models **
import { Endpoint } from './endpoint.model';
import { EventType } from './event-type.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

// One row per (endpoint, event type) the endpoint subscribes to.
// paranoid: an unsubscribed type keeps its row (deleted_at set), so the history stays.
@Table({ tableName: 'endpoint_event_types', paranoid: true })
export class EndpointEventType extends Model<
  InferAttributes<EndpointEventType>,
  InferCreationAttributes<EndpointEventType>
> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @ForeignKey(() => Endpoint)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare endpoint_id: string;

  @ForeignKey(() => EventType)
  @Column({ type: DataTypes.STRING(100), allowNull: false })
  declare event_type_name: string;

  @BelongsTo(() => Endpoint, { foreignKey: 'endpoint_id' })
  declare endpoint?: NonAttribute<Endpoint>;

  @BelongsTo(() => EventType, { foreignKey: 'event_type_name', targetKey: 'name' })
  declare event_type?: NonAttribute<EventType>;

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
