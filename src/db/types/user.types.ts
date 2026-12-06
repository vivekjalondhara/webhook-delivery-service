// Shape of rows in the users table, as repositories write them.

export interface NewUser {
  name: string;
  email: string;
  password_hash: string;
}
