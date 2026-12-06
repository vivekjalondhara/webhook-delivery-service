// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { Column, CreatedAt, DeletedAt, HasMany, Model, Table, UpdatedAt } from 'sequelize-typescript';

// ** Models **
import { Delivery } from './delivery.model';
import { Endpoint } from './endpoint.model';
import { Event } from './event.model';
import { Notification } from './notification.model';
import { OrderingKey } from './ordering-key.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

@Table({ tableName: 'users', paranoid: true })
export class User extends Model<InferAttributes<User>, InferCreationAttributes<User>> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @Column({ type: DataTypes.STRING(100), allowNull: false })
  declare name: string;

  @Column({ type: DataTypes.STRING(255), allowNull: false })
  declare email: string;

  @Column({ type: DataTypes.TEXT, allowNull: false })
  declare password_hash: string;

  @Column({ type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false })
  declare is_admin: CreationOptional<boolean>;

  @Column({ type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true })
  declare is_active: CreationOptional<boolean>;

  @Column(DataTypes.DATE)
  declare last_login_at: Date | null;

  @HasMany(() => Endpoint, { foreignKey: 'user_id' })
  declare endpoints?: NonAttribute<Endpoint[]>;

  @HasMany(() => Event, { foreignKey: 'user_id' })
  declare events?: NonAttribute<Event[]>;

  @HasMany(() => Delivery, { foreignKey: 'user_id' })
  declare deliveries?: NonAttribute<Delivery[]>;

  @HasMany(() => Notification, { foreignKey: 'user_id' })
  declare notifications?: NonAttribute<Notification[]>;

  @HasMany(() => OrderingKey, { foreignKey: 'user_id' })
  declare ordering_keys?: NonAttribute<OrderingKey[]>;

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
