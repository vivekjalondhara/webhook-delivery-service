export type ResponseType = 'success' | 'error';

// Shape of every JSON response.
export interface ApiResponse<T> {
  data: T;
  message: string;
  toast: boolean;
  responseType: ResponseType;
}
