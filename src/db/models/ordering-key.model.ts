// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { BelongsTo, Column, CreatedAt, DeletedAt, ForeignKey, Model, Table, UpdatedAt } from 'sequelize-typescript';

// ** Models **
import { User } from './user.model';

// ** Types **
import type { BigIntString } from '@/db/types/event.types';

// One row per (user, ordering key). Publish locks the row and takes next_seq, so events
// published at the same moment still get a strict 1, 2, 3 order.
@Table({ tableName: 'ordering_keys', paranoid: true })
export class OrderingKey extends Model<InferAttributes<OrderingKey>, InferCreationAttributes<OrderingKey>> {
  @ForeignKey(() => User)
  @Column({ type: DataTypes.UUID, primaryKey: true })
  declare user_id: string;

  @Column({ type: DataTypes.STRING(255), primaryKey: true })
  declare ordering_key: string;

  @Column({ type: DataTypes.BIGINT, allowNull: false, defaultValue: 1 })
  declare next_seq: CreationOptional<BigIntString>;

  @BelongsTo(() => User, { foreignKey: 'user_id' })
  declare user?: NonAttribute<User>;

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
