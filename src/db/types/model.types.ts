// ** Packages **
import type { Attributes, Model } from 'sequelize';

// sequelize-typescript's Model declares these camelCase fields; our tables use created_at etc. instead.
type BaseModelFields = 'createdAt' | 'updatedAt' | 'deletedAt' | 'version';

// Column names of a model, for `attributes: [...] satisfies Columns<User>`: a misspelt column fails
// the typecheck instead of the query in production.
export type Columns<M extends Model> = Exclude<keyof Attributes<M>, BaseModelFields>[];
