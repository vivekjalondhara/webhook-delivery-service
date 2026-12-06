// ** Models **
import type { User } from '@/db/models/user.model';

// ** Types **
import type { UserDto } from '@/types/auth.types';

// Only safe fields leave the API: never password_hash.
export const presentUser = (user: User): UserDto => {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    created_at: user.created_at.toISOString(),
  };
};
