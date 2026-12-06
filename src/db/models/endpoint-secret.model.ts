// ** Packages **
import { DataTypes } from 'sequelize';
import type { CreationOptional, InferAttributes, InferCreationAttributes, NonAttribute } from 'sequelize';
import { BelongsTo, Column, CreatedAt, DeletedAt, ForeignKey, Model, Table, UpdatedAt } from 'sequelize-typescript';

// ** Models **
import { Endpoint } from './endpoint.model';

// ** Utils **
import { uuidv7 } from '@/utils/uuid';

// expires_at: null = active, in the future = retiring (still signs), in the past = expired.
@Table({ tableName: 'endpoint_secrets', paranoid: true })
export class EndpointSecret extends Model<InferAttributes<EndpointSecret>, InferCreationAttributes<EndpointSecret>> {
  @Column({ type: DataTypes.UUID, primaryKey: true, defaultValue: uuidv7 })
  declare id: CreationOptional<string>;

  @ForeignKey(() => Endpoint)
  @Column({ type: DataTypes.UUID, allowNull: false })
  declare endpoint_id: string;

  // Never sent to a client or a log: encrypted with SECRET_ENCRYPTION_KEY (see utils/secret.ts).
  @Column({ type: DataTypes.TEXT, allowNull: false })
  declare secret_encrypted: string;

  @Column(DataTypes.DATE)
  declare expires_at: Date | null;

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
