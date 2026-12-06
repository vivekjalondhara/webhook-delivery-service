// ** Models **
import { User } from "@/db/models/user.model";

// ** Types **
import type { Columns } from "@/db/types/model.types";
import type { NewUser } from "@/db/types/user.types";

// What the API needs about a user: who it is and what it may do. Never the password hash.
const USER_FIELDS = [
  "id",
  "name",
  "email",
  "is_admin",
  "is_active",
  "created_at",
] satisfies Columns<User>;

// Login only: the one query that reads the password hash, to check the password.
export const findUserForLogin = (email: string): Promise<User | null> =>
  User.findOne({
    attributes: [...USER_FIELDS, "password_hash"] satisfies Columns<User>,
    where: { email },
  });

// Register: is the email taken? No row is loaded at all.
export const isEmailTaken = async (email: string): Promise<boolean> => {
  const count = await User.count({ where: { email } });
  return count > 0;
};

// Session check on every request, and publish (the tenant must be active).
export const findUserById = (id: string): Promise<User | null> =>
  User.findByPk(id, { attributes: USER_FIELDS });

export const createUser = (values: NewUser): Promise<User> =>
  User.create(values);

export const setLastLogin = async (id: string): Promise<void> => {
  await User.update({ last_login_at: new Date() }, { where: { id } });
};
