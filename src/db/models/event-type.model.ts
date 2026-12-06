// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { Column, CreatedAt, DeletedAt, HasMany, Model, Table, UpdatedAt } from 'sequelize-typescript';

// ** Models **
import { EndpointEventType } from './endpoint-event-type.model';
import { Event } from './event.model';

@Table({ tableName: 'event_types', paranoid: true })
export class EventType extends Model<InferAttributes<EventType>, InferCreationAttributes<EventType>> {
  @Column({ type: DataTypes.STRING(100), primaryKey: true })
  declare name: string;

  @Column(DataTypes.TEXT)
  declare description: string | null;

  @Column({ type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true })
  declare is_active: CreationOptional<boolean>;

  @HasMany(() => Event, { foreignKey: 'event_type', sourceKey: 'name' })
  declare events?: NonAttribute<Event[]>;

  @HasMany(() => EndpointEventType, { foreignKey: 'event_type_name', sourceKey: 'name' })
  declare subscriptions?: NonAttribute<EndpointEventType[]>;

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
