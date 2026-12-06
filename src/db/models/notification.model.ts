// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { BelongsTo, Column, CreatedAt, DeletedAt, ForeignKey, Model, Table, UpdatedAt } from 'sequelize-typescript';

// ** Models **
import { Endpoint } from './endpoint.model';
import { User } from './user.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

// ** Types **
import type { NotificationType } from '@/db/types/notification.types';

// A message for an endpoint's owner, e.g. "your endpoint was disabled". The simulated notification.
@Table({ tableName: 'notifications', paranoid: true })
export class Notification extends Model<InferAttributes<Notification>, InferCreationAttributes<Notification>> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @ForeignKey(() => User)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare user_id: string;

  @ForeignKey(() => Endpoint)
  @Column(DataTypes.UUID)
  declare endpoint_id: string | null;

  @Column({ type: DataTypes.STRING(50), allowNull: false })
  declare type: NotificationType;

  @Column({ type: DataTypes.TEXT, allowNull: false })
  declare message: string;

  @BelongsTo(() => User, { foreignKey: 'user_id' })
  declare user?: NonAttribute<User>;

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
